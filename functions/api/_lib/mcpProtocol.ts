import { BRUSH_PACKS, BRUSH_PRESETS } from '../../../src/engine/brushes/BrushPresets.ts';
import {
  GURAT_AI_TOOLS,
  GURAT_DRAWING_HANDBOOK,
  getToolSpec,
} from '../../../src/engine/ai/toolCatalog.ts';
import {
  GURAT_AI_TOOL_NAMES,
  type GuratAiToolName,
  type ToolCallResult,
  type ToolErrorCode,
  type ToolImagePayload,
} from '../../../src/engine/ai/types.ts';
import { hasMcpScope, type McpPrincipal, type McpScope } from './mcpAuth.ts';
import { dispatchToLiveBridge, type AgentBridgeDispatchResult } from './mcpBridge.ts';
import { listCloudProjectsForUser, runCloudTool } from './mcpCloudRunner.ts';
import type { PagesEnv } from './types.ts';

export const MCP_PROTOCOL_VERSION = '2025-03-26';
export const MCP_SERVER_NAME = 'gurat';
export const MCP_SERVER_VERSION = '1.0.0';

const MAX_JSON_RPC_BATCH_SIZE = 20;
const TOOL_NAME_SET = new Set<string>(GURAT_AI_TOOL_NAMES);
const READ_TOOLS = new Set<string>([
  'get_gurat_capabilities',
  'inspect_scene',
  'capture_viewport',
  'list_brushes',
  'get_object_details',
]);
const VALID_ERROR_CODES = new Set<string>([
  'INVALID_ARGS',
  'NOT_FOUND',
  'READ_ONLY_VIEWER',
  'REQUIRES_LIVE_BROWSER',
  'PROJECT_TOO_LARGE_FOR_HEADLESS',
  'PAYLOAD_TOO_LARGE',
  'LIVE_TAB_DISCONNECTED',
  'EXECUTION_FAILED',
  'FORBIDDEN',
]);
const VALID_IMAGE_MIME_TYPES = new Set<string>(['image/png', 'image/jpeg', 'image/webp']);

export interface McpResourceDescriptor {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

export interface McpPromptArgument {
  name: string;
  description: string;
  required: boolean;
}

export interface McpPromptDescriptor {
  name: string;
  description: string;
  arguments: McpPromptArgument[];
}

export const MCP_RESOURCES: readonly McpResourceDescriptor[] = Object.freeze([
  {
    uri: 'gurat://scene/current',
    name: 'Current Scene Summary',
    description:
      'Summary of the active Gurat scene from a connected live tab, or the latest cloud project.',
    mimeType: 'application/json',
  },
  {
    uri: 'gurat://brushes/catalog',
    name: 'Gurat Brush Catalog',
    description: 'Built-in Gurat brush packs and preset metadata for selecting brushes.',
    mimeType: 'application/json',
  },
  {
    uri: 'gurat://projects/list',
    name: 'Cloud Projects List',
    description: 'List of private Gurat cloud projects accessible to the authenticated user.',
    mimeType: 'application/json',
  },
  {
    uri: 'gurat://guides/3d-drawing-handbook',
    name: 'Gurat 3D & 2D Drawing Handbook',
    description: 'Coordinate conventions, studio workflows, batching tips, and live/cloud guidance.',
    mimeType: 'text/markdown',
  },
]);

export const MCP_PROMPTS: readonly McpPromptDescriptor[] = Object.freeze([
  {
    name: 'sketch-3d-scene',
    description: 'Plan and draw a structured 3D sketch in Gurat using grouped native strokes.',
    arguments: [
      { name: 'subject', description: 'What to sketch in 3D space.', required: true },
      { name: 'style', description: 'Brush style such as ink, charcoal, or neon.', required: false },
    ],
  },
  {
    name: 'illustrate-2d-layer',
    description: 'Compose a layered 2D artwork on a Gurat canvas plane with normalized UV coordinates.',
    arguments: [
      { name: 'subject', description: 'Subject of the 2D illustration.', required: true },
      { name: 'canvasName', description: 'Optional canvas plane name.', required: false },
    ],
  },
  {
    name: 'create-comic-page',
    description: 'Lay out a comic page with panels, speech balloons, captions, and camera bindings.',
    arguments: [
      { name: 'storyBeat', description: 'Scene or story beat to depict.', required: true },
      { name: 'panelCount', description: 'Target panel count (1 to 6).', required: false },
    ],
  },
  {
    name: 'light-and-stage',
    description: 'Stage lighting, environment, camera framing, and post-FX for the current scene.',
    arguments: [
      { name: 'mood', description: 'Lighting mood such as sunset, moonlit, or studio.', required: true },
      { name: 'postFx', description: 'Optional post-FX focus such as bloom or toon.', required: false },
    ],
  },
]);

export interface McpContentBlock {
  type: 'text' | 'image';
  text?: string;
  data?: string;
  mimeType?: string;
}

export interface McpToolCallResponse {
  content: McpContentBlock[];
  structuredContent: Record<string, unknown>;
  isError: boolean;
}

export interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: JsonRpcError;
}

export interface McpDispatchContext {
  request: Request;
  env: PagesEnv;
  principal: McpPrincipal;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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

function hasAnyReadScope(principal: McpPrincipal): boolean {
  return (
    hasMcpScope(principal, 'studio:read') ||
    hasMcpScope(principal, 'studio:write') ||
    hasMcpScope(principal, 'projects:write')
  );
}

function collectRequiredScopesForTool(
  tool: string,
  rawArgs: Record<string, unknown>,
  out: Set<McpScope>,
): void {
  if (READ_TOOLS.has(tool)) {
    out.add('studio:read');
    return;
  }

  if (tool === 'manage_projects') {
    const action = typeof rawArgs.action === 'string' ? rawArgs.action : '';
    if (action === 'list_cloud') {
      out.add('studio:read');
    } else {
      out.add('projects:write');
    }
    return;
  }

  if (tool === 'run_studio_batch') {
    const steps = rawArgs.steps;
    if (!Array.isArray(steps) || steps.length === 0) {
      out.add('studio:write');
      return;
    }
    for (const step of steps) {
      if (!isPlainObject(step) || typeof step.tool !== 'string') {
        out.add('studio:write');
        continue;
      }
      if (step.tool === 'run_studio_batch') {
        out.add('studio:write');
        continue;
      }
      const stepArgs = isPlainObject(step.args) ? step.args : {};
      collectRequiredScopesForTool(step.tool, stepArgs, out);
    }
    return;
  }

  out.add('studio:write');
}

export function getRequiredScopesForTool(tool: string, rawArgs: Record<string, unknown>): McpScope[] {
  const scopes = new Set<McpScope>();
  collectRequiredScopesForTool(tool, rawArgs, scopes);
  return [...scopes];
}

export function checkToolAuthorization(
  principal: McpPrincipal,
  tool: string,
  rawArgs: Record<string, unknown>,
): { allowed: true } | { allowed: false; missingScope: McpScope; message: string } {
  const required = getRequiredScopesForTool(tool, rawArgs);
  for (const scope of required) {
    if (scope === 'studio:read') {
      if (!hasAnyReadScope(principal)) {
        return {
          allowed: false,
          missingScope: scope,
          message: `Tool "${tool}" requires scope "studio:read" (or write scope).`,
        };
      }
    } else if (!hasMcpScope(principal, scope)) {
      return {
        allowed: false,
        missingScope: scope,
        message: `Tool "${tool}" requires scope "${scope}".`,
      };
    }
  }
  return { allowed: true };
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

export function formatToolResultForMcp(result: ToolCallResult): McpToolCallResponse {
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

  const content: McpContentBlock[] = [
    {
      type: 'text',
      text: JSON.stringify(structuredContent),
    },
  ];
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

function extractRoutingHints(
  tool: GuratAiToolName,
  rawArgs: Record<string, unknown>,
  meta: Record<string, unknown>,
): {
  forceCloud: boolean;
  targetProjectId?: string;
  toolArgs: Record<string, unknown>;
} {
  const spec = getToolSpec(tool);
  const props = spec?.parameters.properties ?? {};
  const toolArgs: Record<string, unknown> = { ...rawArgs };

  const metaTarget = meta.target === 'cloud' || meta.target === 'active' ? meta.target : undefined;
  const argTarget =
    rawArgs.target === 'cloud' || rawArgs.target === 'active' ? rawArgs.target : undefined;
  if (tool !== 'manage_projects' && !('target' in props) && argTarget !== undefined) {
    delete toolArgs.target;
  }

  const metaProjectId =
    typeof meta.projectId === 'string' && meta.projectId.trim().length > 0
      ? meta.projectId.trim()
      : undefined;
  const argProjectId =
    typeof rawArgs.projectId === 'string' && rawArgs.projectId.trim().length > 0
      ? rawArgs.projectId.trim()
      : undefined;
  if (tool !== 'manage_projects' && !('projectId' in props) && typeof rawArgs.projectId === 'string') {
    delete toolArgs.projectId;
  }

  const target = argTarget ?? metaTarget;
  const isListCloud = tool === 'manage_projects' && rawArgs.action === 'list_cloud';
  const forceCloud = isListCloud || target === 'cloud';
  const targetProjectId = argProjectId ?? metaProjectId;

  return { forceCloud, targetProjectId, toolArgs };
}

function normalizeLiveBridgeResult(
  tool: GuratAiToolName,
  bridge: AgentBridgeDispatchResult,
): ToolCallResult {
  if (!bridge.ok) {
    const errorCode: ToolErrorCode =
      typeof bridge.errorCode === 'string' && VALID_ERROR_CODES.has(bridge.errorCode)
        ? (bridge.errorCode as ToolErrorCode)
        : 'EXECUTION_FAILED';
    const message =
      typeof bridge.error === 'string' && bridge.error.length > 0
        ? bridge.error
        : `Live browser failed to execute "${tool}".`;
    return {
      ok: false,
      tool,
      executionMode: 'live',
      summary: message,
      errorCode,
      error: message,
    };
  }

  const bridgeImages = normalizeImages(bridge.images);
  const raw = bridge.result;
  if (isPlainObject(raw) && typeof raw.ok === 'boolean' && typeof raw.summary === 'string') {
    const resultImages = normalizeImages(raw.images);
    const images = resultImages.length > 0 ? resultImages : bridgeImages;
    const errorCode =
      typeof raw.errorCode === 'string' && VALID_ERROR_CODES.has(raw.errorCode)
        ? (raw.errorCode as ToolErrorCode)
        : undefined;
    return {
      ok: raw.ok,
      tool,
      executionMode: 'live',
      summary: raw.summary,
      ...(isPlainObject(raw.data) ? { data: raw.data } : {}),
      ...(isPlainObject(raw.diff) ? { diff: raw.diff as ToolCallResult['diff'] } : {}),
      ...(images.length > 0 ? { images } : {}),
      ...(errorCode ? { errorCode } : {}),
      ...(typeof raw.error === 'string' ? { error: raw.error } : {}),
    };
  }

  return {
    ok: true,
    tool,
    executionMode: 'live',
    summary: `Executed "${tool}" in live browser tab.`,
    ...(isPlainObject(raw) ? { data: raw } : raw !== undefined ? { data: { value: raw } } : {}),
    ...(bridgeImages.length > 0 ? { images: bridgeImages } : {}),
  };
}

async function routeToolCall(
  ctx: McpDispatchContext,
  tool: GuratAiToolName,
  rawArgs: Record<string, unknown>,
  meta: Record<string, unknown>,
): Promise<ToolCallResult> {
  const authz = checkToolAuthorization(ctx.principal, tool, rawArgs);
  if (!authz.allowed) {
    return {
      ok: false,
      tool,
      summary: authz.message,
      errorCode: 'FORBIDDEN',
      error: authz.message,
    };
  }

  const { forceCloud, targetProjectId, toolArgs } = extractRoutingHints(tool, rawArgs, meta);

  if (!forceCloud) {
    const callerName =
      ctx.principal.clientName ??
      (ctx.principal.authKind === 'api_key' ? 'Personal API Key' : 'MCP Client');
    const bridgeResult = await dispatchToLiveBridge(ctx.env, ctx.request, {
      userId: ctx.principal.userId,
      tool,
      args: toolArgs,
      ...(targetProjectId ? { targetProjectId } : {}),
      callerName,
    });

    if (bridgeResult.connected) {
      return normalizeLiveBridgeResult(tool, bridgeResult);
    }
  }

  return runCloudTool(ctx.env, ctx.principal.userId, tool, toolArgs, { targetProjectId });
}

function buildPromptText(name: string, args: Record<string, unknown>): { description: string; text: string } | null {
  const str = (key: string, fallback: string) =>
    typeof args[key] === 'string' && args[key].trim().length > 0 ? args[key].trim() : fallback;

  switch (name) {
    case 'sketch-3d-scene': {
      const subject = str('subject', 'an architectural study');
      const style = str('style', 'clean ink');
      return {
        description: `Sketch "${subject}" in 3D space using ${style} strokes.`,
        text: [
          `Create a 3D Gurat artwork depicting: ${subject}.`,
          `Visual style: ${style}.`,
          'Steps:',
          '1. Call get_gurat_capabilities and list_brushes to pick fitting brushes.',
          '2. Create organized groups via manage_canvases_and_layers (for example ground, silhouette, details).',
          '3. Block out primary masses with draw_shapes or draw_strokes inside run_studio_batch.',
          '4. Add expressive contour and accent strokes, keeping world scale around 2 to 4 units tall.',
          '5. If running in Live mode, call capture_viewport to review silhouette and proportions, then refine.',
        ].join('\n'),
      };
    }
    case 'illustrate-2d-layer': {
      const subject = str('subject', 'a botanical study');
      const canvasName = str('canvasName', 'Illustration Plane');
      return {
        description: `Illustrate "${subject}" on a 2D canvas plane.`,
        text: [
          `Create a layered 2D Gurat illustration of: ${subject}.`,
          `Target canvas plane name: ${canvasName}.`,
          'Steps:',
          '1. Inspect the scene with inspect_scene.',
          `2. Create or reuse a canvas plane named "${canvasName}" with background, linework, and shading layers.`,
          '3. Paint base tones using create_fill_regions or paint_pixel_layer, then add crisp linework using draw_strokes with normalized UV points2d [0..1].',
          '4. Keep strokes layered cleanly from back to front and review with capture_viewport in Live mode.',
        ].join('\n'),
      };
    }
    case 'create-comic-page': {
      const storyBeat = str('storyBeat', 'a quiet moment before a journey');
      const panelCount = str('panelCount', '4');
      return {
        description: `Build a ${panelCount}-panel comic page for: ${storyBeat}.`,
        text: [
          `Create a Gurat comic page with ${panelCount} panels depicting: ${storyBeat}.`,
          'Steps:',
          '1. Initialize or inspect the comic document via manage_comic (action: init or add_page).',
          '2. Frame distinct camera viewpoints using set_camera and manage_bookmarks.',
          `3. Place ${panelCount} balanced panel rectangles using manage_comic (action: add_panel) with normalized rect [x, y, w, h].`,
          '4. Add speech balloons, captions, or SFX using manage_comic (action: add_decoration).',
          '5. In Live mode, render panel previews with manage_comic (action: render_panel).',
        ].join('\n'),
      };
    }
    case 'light-and-stage': {
      const mood = str('mood', 'warm studio');
      const postFx = str('postFx', 'subtle shadows and paper grain');
      return {
        description: `Light and stage the current scene for a "${mood}" mood.`,
        text: [
          `Stage the active Gurat scene with a "${mood}" lighting mood.`,
          `Post-FX focus: ${postFx}.`,
          'Steps:',
          '1. Call inspect_scene to inspect existing lights, environment, camera, and bounds.',
          '2. Update backgroundColor, sunMode, lightAzimuth, lightElevation, shadowsEnabled, and post-FX with set_environment_and_lights.',
          '3. Add key/rim/fill point or spot lamps where they enhance form readability.',
          '4. Adjust camera framing via set_camera and save a bookmark with manage_bookmarks.',
          '5. In Live mode, inspect the final look with capture_viewport.',
        ].join('\n'),
      };
    }
    default:
      return null;
  }
}

async function readResource(
  ctx: McpDispatchContext,
  uri: string,
): Promise<{ ok: true; mimeType: string; text: string } | { ok: false; code: number; message: string }> {
  if (!hasAnyReadScope(ctx.principal)) {
    return { ok: false, code: -32003, message: 'Forbidden: read scope is required.' };
  }

  switch (uri) {
    case 'gurat://guides/3d-drawing-handbook':
      return {
        ok: true,
        mimeType: 'text/markdown',
        text: GURAT_DRAWING_HANDBOOK,
      };

    case 'gurat://brushes/catalog':
      return {
        ok: true,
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
      };

    case 'gurat://projects/list': {
      const listed = await listCloudProjectsForUser(ctx.env, ctx.principal.userId);
      if (!listed.ok) {
        return { ok: false, code: -32000, message: listed.error };
      }
      return {
        ok: true,
        mimeType: 'application/json',
        text: JSON.stringify({ projects: listed.projects }),
      };
    }

    case 'gurat://scene/current': {
      const result = await routeToolCall(ctx, 'inspect_scene', {}, {});
      if (!result.ok) {
        return {
          ok: false,
          code: -32000,
          message: `${result.errorCode ?? 'EXECUTION_FAILED'}: ${result.error ?? result.summary}`,
        };
      }
      return {
        ok: true,
        mimeType: 'application/json',
        text: JSON.stringify({
          executionMode: result.executionMode,
          summary: result.summary,
          data: result.data ?? {},
        }),
      };
    }

    default:
      return { ok: false, code: -32002, message: `Resource not found: ${uri}` };
  }
}

async function handleSingleMessage(
  msg: unknown,
  ctx: McpDispatchContext,
): Promise<JsonRpcResponse | null> {
  if (!isPlainObject(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    const id = isPlainObject(msg) && (typeof msg.id === 'string' || typeof msg.id === 'number') ? msg.id : null;
    return jsonRpcError(id, -32600, 'Invalid Request');
  }

  const req = msg as JsonRpcRequest;
  const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && req.id !== undefined;
  const id: string | number | null =
    typeof req.id === 'string' || typeof req.id === 'number' ? req.id : null;
  const method = req.method as string;
  const params = isPlainObject(req.params) ? req.params : {};

  // Notifications carry no id and expect HTTP 202 Accepted with no body.
  if (!hasId || method.startsWith('notifications/')) {
    return null;
  }

  try {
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
        const rawArgs = isPlainObject(params.arguments) ? params.arguments : {};
        const meta = isPlainObject(params._meta) ? params._meta : {};
        const result = await routeToolCall(ctx, toolName as GuratAiToolName, rawArgs, meta);
        return jsonRpcResult(id, formatToolResultForMcp(result));
      }

      case 'resources/list':
        return jsonRpcResult(id, {
          resources: MCP_RESOURCES.map((r) => ({ ...r })),
        });

      case 'resources/read': {
        const uri = typeof params.uri === 'string' ? params.uri : '';
        if (!uri) {
          return jsonRpcError(id, -32602, 'Resource uri is required.');
        }
        const read = await readResource(ctx, uri);
        if (!read.ok) {
          return jsonRpcError(id, read.code, read.message);
        }
        return jsonRpcResult(id, {
          contents: [
            {
              uri,
              mimeType: read.mimeType,
              text: read.text,
            },
          ],
        });
      }

      case 'prompts/list':
        return jsonRpcResult(id, {
          prompts: MCP_PROMPTS.map((p) => ({
            ...p,
            arguments: p.arguments.map((a) => ({ ...a })),
          })),
        });

      case 'prompts/get': {
        if (!hasAnyReadScope(ctx.principal)) {
          return jsonRpcError(id, -32003, 'Forbidden: read scope is required.');
        }
        const name = typeof params.name === 'string' ? params.name : '';
        const args = isPlainObject(params.arguments) ? params.arguments : {};
        const built = buildPromptText(name, args);
        if (!built) {
          return jsonRpcError(id, -32602, `Unknown prompt: ${name}`);
        }
        return jsonRpcResult(id, {
          description: built.description,
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: built.text,
              },
            },
          ],
        });
      }

      default:
        return jsonRpcError(id, -32601, `Method not found: ${method}`);
    }
  } catch {
    return jsonRpcError(id, -32603, 'Internal server error.');
  }
}

export async function handleMcpJsonRpc(
  payload: unknown,
  ctx: McpDispatchContext,
): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
  if (Array.isArray(payload)) {
    if (payload.length === 0 || payload.length > MAX_JSON_RPC_BATCH_SIZE) {
      return jsonRpcError(null, -32600, `Invalid batch size (expected 1 to ${MAX_JSON_RPC_BATCH_SIZE}).`);
    }
    const responses: JsonRpcResponse[] = [];
    for (const item of payload) {
      const res = await handleSingleMessage(item, ctx);
      if (res !== null) responses.push(res);
    }
    return responses.length > 0 ? responses : null;
  }

  return handleSingleMessage(payload, ctx);
}
