import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { executeHeadlessTool } from '../../../src/engine/ai/HeadlessProjectExecutor.ts';
import {
  createHeadlessProjectFromTemplate,
  parseHeadlessProjectJson,
  serializeHeadlessProject,
} from '../../../src/engine/ai/projectValidation.ts';
import { GURAT_AI_TOOLS, GURAT_DRAWING_HANDBOOK } from '../../../src/engine/ai/toolCatalog.ts';
import {
  GURAT_AI_TOOL_NAMES,
  type GuratAiToolName,
  type ToolCallResult,
  type ToolImagePayload,
} from '../../../src/engine/ai/types.ts';
import { BRUSH_PACKS, BRUSH_PRESETS } from '../../../src/engine/brushes/BrushPresets.ts';
import type { GuratProject } from '../../../src/engine/core/types.ts';
import {
  MCP_PROTOCOL_VERSION,
  type GuratRemoteMcpClient,
  type JsonRpcResponse,
} from './remoteClient.ts';

const MCP_SERVER_NAME = 'gurat';
const MCP_SERVER_VERSION = '1.0.0';
const TOOL_NAME_SET = new Set<string>(GURAT_AI_TOOL_NAMES);
const VALID_IMAGE_MIME_TYPES = new Set<string>(['image/png', 'image/jpeg', 'image/webp']);
const RELAYED_METHODS = new Set<string>([
  'initialize',
  'ping',
  'tools/list',
  'tools/call',
  'resources/list',
  'resources/read',
  'prompts/list',
  'prompts/get',
]);

const LOCAL_RESOURCES = Object.freeze([
  {
    uri: 'gurat://scene/current',
    name: 'Current Scene Summary',
    description: 'Summary of the local .gurat project currently bound to this stdio server.',
    mimeType: 'application/json',
  },
  {
    uri: 'gurat://brushes/catalog',
    name: 'Gurat Brush Catalog',
    description: 'Built-in Gurat brush packs and preset metadata for selecting brushes.',
    mimeType: 'application/json',
  },
  {
    uri: 'gurat://guides/3d-drawing-handbook',
    name: 'Gurat 3D & 2D Drawing Handbook',
    description: 'Coordinate conventions, studio workflows, and batching tips.',
    mimeType: 'text/markdown',
  },
]);

export interface StdioMcpServerOptions {
  client?: GuratRemoteMcpClient;
  localFilePath?: string;
  stdin: NodeJS.ReadableStream;
  stdout: NodeJS.WritableStream;
  stderr?: NodeJS.WritableStream;
}

export interface StdioMcpServer {
  start(): Promise<void>;
  close(): void;
}

interface McpContentBlock {
  type: 'text' | 'image';
  text?: string;
  data?: string;
  mimeType?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isErrnoWithCode(err: unknown, code: string): boolean {
  return typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === code;
}

function jsonRpcResult(id: string | number | null, result: unknown): JsonRpcResponse {
  return { jsonrpc: '2.0', id, result };
}

function jsonRpcError(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: data !== undefined ? { code, message, data } : { code, message },
  };
}

function normalizeImages(raw: unknown): ToolImagePayload[] {
  if (!Array.isArray(raw)) return [];
  const out: ToolImagePayload[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const mimeType = typeof item.mimeType === 'string' ? item.mimeType : '';
    const base64 = typeof item.base64 === 'string' ? item.base64 : '';
    if (!VALID_IMAGE_MIME_TYPES.has(mimeType) || base64.length === 0) continue;
    const img: ToolImagePayload = {
      mimeType: mimeType as ToolImagePayload['mimeType'],
      base64,
    };
    if (typeof item.width === 'number' && Number.isFinite(item.width)) img.width = item.width;
    if (typeof item.height === 'number' && Number.isFinite(item.height)) img.height = item.height;
    out.push(img);
  }
  return out;
}

function formatToolResultForMcp(result: ToolCallResult): {
  content: McpContentBlock[];
  structuredContent: Record<string, unknown>;
  isError: boolean;
} {
  const images = normalizeImages(result.images);
  const structuredContent: Record<string, unknown> = {
    ok: result.ok,
    tool: result.tool,
    ...(result.executionMode ? { executionMode: result.executionMode } : {}),
    summary: result.summary,
    ...(result.data !== undefined ? { data: result.data } : {}),
    ...(result.diff !== undefined ? { diff: result.diff } : {}),
    ...(result.errorCode !== undefined ? { errorCode: result.errorCode } : {}),
    ...(result.error !== undefined ? { error: result.error } : {}),
    ...(images.length > 0
      ? {
          imageCount: images.length,
          imagesMeta: images.map((img) => ({
            mimeType: img.mimeType,
            ...(img.width !== undefined ? { width: img.width } : {}),
            ...(img.height !== undefined ? { height: img.height } : {}),
          })),
        }
      : {}),
  };

  const content: McpContentBlock[] = [{ type: 'text', text: JSON.stringify(structuredContent) }];
  for (const img of images) {
    content.push({
      type: 'image',
      mimeType: img.mimeType,
      data: img.base64,
    });
  }

  return {
    content,
    structuredContent,
    isError: !result.ok,
  };
}

async function loadLocalProject(filePath: string): Promise<
  { ok: true; project: GuratProject } | { ok: false; error: string }
> {
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (err) {
    if (isErrnoWithCode(err, 'ENOENT')) {
      const name = basename(filePath, '.gurat').trim() || 'Untitled Sketch';
      const id = `local-${randomBytes(6).toString('hex')}`;
      return { ok: true, project: createHeadlessProjectFromTemplate(id, name, 'blank-3d') };
    }
    return {
      ok: false,
      error: `Failed to read "${filePath}": ${err instanceof Error ? err.message : 'unknown error'}`,
    };
  }

  const parsed = parseHeadlessProjectJson(raw);
  if (!parsed.ok) {
    return { ok: false, error: `Invalid .gurat project "${filePath}": ${parsed.error}` };
  }
  return { ok: true, project: parsed.project };
}

async function writeFileAtomic(filePath: string, content: string): Promise<void> {
  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(tmpPath, content, { encoding: 'utf8' });
    await rename(tmpPath, filePath);
  } catch (err) {
    try {
      await unlink(tmpPath);
    } catch {
      // Ignore cleanup failure for missing temp file.
    }
    throw err;
  }
}

export function createStdioMcpServer(opts: StdioMcpServerOptions): StdioMcpServer {
  if (!opts.client && !opts.localFilePath) {
    throw new Error('createStdioMcpServer requires either a remote client or a localFilePath.');
  }
  if (opts.client && opts.localFilePath) {
    throw new Error('Specify either a remote client or localFilePath, not both.');
  }

  const { client, localFilePath, stdin, stdout, stderr } = opts;
  let closed = false;
  let rl: ReturnType<typeof createInterface> | null = null;
  let localProject: GuratProject | null = null;

  const logStderr = (message: string) => {
    if (stderr) {
      stderr.write(`[gurat-mcp] ${message}\n`);
    }
  };

  const writeResponse = (resp: JsonRpcResponse) => {
    if (closed) return;
    stdout.write(`${JSON.stringify(resp)}\n`);
  };

  async function ensureLocalProject(): Promise<
    { ok: true; project: GuratProject } | { ok: false; error: string }
  > {
    if (localProject) {
      return { ok: true, project: localProject };
    }
    const loaded = await loadLocalProject(localFilePath as string);
    if (loaded.ok) {
      localProject = loaded.project;
    }
    return loaded;
  }

  async function handleLocalMessage(
    id: string | number | null,
    method: string,
    params: Record<string, unknown>,
  ): Promise<JsonRpcResponse> {
    switch (method) {
      case 'initialize':
        return jsonRpcResult(id, {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: {
            name: MCP_SERVER_NAME,
            version: MCP_SERVER_VERSION,
          },
          instructions: GURAT_DRAWING_HANDBOOK,
        });

      case 'ping':
        return jsonRpcResult(id, {});

      case 'tools/list':
        return jsonRpcResult(id, {
          tools: GURAT_AI_TOOLS.map((spec) => ({
            name: spec.name,
            description: spec.description,
            inputSchema: spec.parameters,
          })),
        });

      case 'tools/call': {
        const toolName = typeof params.name === 'string' ? params.name : '';
        if (!TOOL_NAME_SET.has(toolName)) {
          return jsonRpcError(id, -32602, `Unknown tool: ${toolName}`);
        }
        if (params.arguments !== undefined && !isPlainObject(params.arguments)) {
          return jsonRpcError(id, -32602, 'Tool arguments must be a JSON object.');
        }

        const loaded = await ensureLocalProject();
        if (!loaded.ok) {
          return jsonRpcResult(
            id,
            formatToolResultForMcp({
              ok: false,
              tool: toolName as GuratAiToolName,
              executionMode: 'local-file',
              summary: loaded.error,
              errorCode: 'EXECUTION_FAILED',
              error: loaded.error,
            }),
          );
        }

        const rawArgs = isPlainObject(params.arguments) ? params.arguments : {};
        const execOut = await executeHeadlessTool(
          loaded.project,
          toolName as GuratAiToolName,
          rawArgs,
          { mode: 'local-file', previousProject: loaded.project },
        );

        if (execOut.changed) {
          const serialized = serializeHeadlessProject(execOut.project);
          if (!serialized.ok) {
            return jsonRpcResult(
              id,
              formatToolResultForMcp({
                ok: false,
                tool: toolName as GuratAiToolName,
                executionMode: 'local-file',
                summary: serialized.error,
                errorCode: 'PROJECT_TOO_LARGE_FOR_HEADLESS',
                error: serialized.error,
              }),
            );
          }
          await writeFileAtomic(localFilePath as string, serialized.json);
          localProject = execOut.project;
        }

        return jsonRpcResult(id, formatToolResultForMcp(execOut.result));
      }

      case 'resources/list':
        return jsonRpcResult(id, {
          resources: LOCAL_RESOURCES.map((r) => ({ ...r })),
        });

      case 'resources/read': {
        const uri = typeof params.uri === 'string' ? params.uri : '';
        if (!uri) {
          return jsonRpcError(id, -32602, 'Resource uri is required.');
        }

        if (uri === 'gurat://guides/3d-drawing-handbook') {
          return jsonRpcResult(id, {
            contents: [{ uri, mimeType: 'text/markdown', text: GURAT_DRAWING_HANDBOOK }],
          });
        }

        if (uri === 'gurat://brushes/catalog') {
          return jsonRpcResult(id, {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify({
                  packCount: BRUSH_PACKS.length,
                  brushCount: BRUSH_PRESETS.length,
                  packs: BRUSH_PACKS.map((p) => ({
                    id: p.id,
                    name: p.name,
                    category: p.category,
                  })),
                  brushes: BRUSH_PRESETS.map((b) => ({
                    id: b.id,
                    name: b.name,
                    category: b.category,
                    packId: b.packId ?? null,
                    builder: b.builder,
                    grainTextureId: b.grainTextureId,
                    defaultMaterialMode: b.defaultMaterialMode,
                    defaultSize: b.defaultSize,
                    defaultOpacity: b.defaultOpacity,
                    shaderFx: b.shaderFx ?? null,
                    description: b.description,
                  })),
                }),
              },
            ],
          });
        }

        if (uri === 'gurat://scene/current') {
          const loaded = await ensureLocalProject();
          if (!loaded.ok) {
            return jsonRpcError(id, -32000, loaded.error);
          }
          const inspect = await executeHeadlessTool(loaded.project, 'inspect_scene', {}, {
            mode: 'local-file',
          });
          if (!inspect.result.ok) {
            return jsonRpcError(
              id,
              -32000,
              `${inspect.result.errorCode ?? 'EXECUTION_FAILED'}: ${inspect.result.error ?? inspect.result.summary}`,
            );
          }
          return jsonRpcResult(id, {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify({
                  executionMode: 'local-file',
                  summary: inspect.result.summary,
                  data: inspect.result.data ?? {},
                }),
              },
            ],
          });
        }

        return jsonRpcError(id, -32002, `Resource not found: ${uri}`);
      }

      case 'prompts/list':
        return jsonRpcResult(id, { prompts: [] });

      case 'prompts/get':
        return jsonRpcError(id, -32602, `Unknown prompt: ${String(params.name ?? '')}`);

      default:
        return jsonRpcError(id, -32601, `Method not found: ${method}`);
    }
  }

  async function processLine(rawLine: string): Promise<void> {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) return;

    let msg: unknown;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      writeResponse(jsonRpcError(null, -32700, 'Parse error: invalid JSON.'));
      return;
    }

    if (!isPlainObject(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      const invalidId =
        isPlainObject(msg) && (typeof msg.id === 'string' || typeof msg.id === 'number')
          ? msg.id
          : null;
      writeResponse(jsonRpcError(invalidId, -32600, 'Invalid Request'));
      return;
    }

    const method = msg.method;
    const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined;
    const isNotification = !hasId || method.startsWith('notifications/');
    const id: string | number | null =
      typeof msg.id === 'string' || typeof msg.id === 'number' ? msg.id : null;
    const params = isPlainObject(msg.params) ? msg.params : undefined;

    if (client) {
      if (isNotification) {
        try {
          await client.rpc(method, params);
        } catch (err) {
          logStderr(
            `Failed to relay notification "${method}": ${err instanceof Error ? err.message : 'unknown error'}`,
          );
        }
        return;
      }

      if (!RELAYED_METHODS.has(method)) {
        writeResponse(jsonRpcError(id, -32601, `Method not found: ${method}`));
        return;
      }

      try {
        const remoteResp = await client.rpc(method, params, id ?? undefined);
        writeResponse({ ...remoteResp, id });
      } catch (err) {
        writeResponse(
          jsonRpcError(
            id,
            -32000,
            err instanceof Error ? err.message : 'Remote MCP request failed.',
          ),
        );
      }
      return;
    }

    if (isNotification) {
      return;
    }

    try {
      const localResp = await handleLocalMessage(id, method, params ?? {});
      writeResponse(localResp);
    } catch (err) {
      writeResponse(
        jsonRpcError(
          id,
          -32603,
          err instanceof Error ? err.message : 'Internal stdio MCP error.',
        ),
      );
    }
  }

  return {
    start(): Promise<void> {
      return new Promise<void>((resolve) => {
        let queue: Promise<void> = Promise.resolve();
        rl = createInterface({ input: stdin, crlfDelay: Infinity });

        rl.on('line', (line: string) => {
          queue = queue.then(() => processLine(line)).catch((err: unknown) => {
            logStderr(err instanceof Error ? err.message : 'Unhandled line processing error.');
          });
        });

        rl.on('close', () => {
          void queue.then(() => resolve());
        });
      });
    },
    close(): void {
      closed = true;
      rl?.close();
    },
  };
}
