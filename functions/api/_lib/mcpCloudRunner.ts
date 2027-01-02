import { executeHeadlessTool } from '../../../src/engine/ai/HeadlessProjectExecutor.ts';
import {
  createHeadlessProjectFromTemplate,
  parseHeadlessProjectJson,
  serializeHeadlessProject,
} from '../../../src/engine/ai/projectValidation.ts';
import type { GuratAiToolName, ToolCallResult } from '../../../src/engine/ai/types.ts';
import { validateToolArgs } from '../../../src/engine/ai/validators.ts';
import type { GuratProject } from '../../../src/engine/core/types.ts';
import {
  generateUuid,
  MAX_CLOUD_PROJECTS_PER_USER,
  nowSec,
  sanitizeText,
  utf8ToBytes,
} from './security.ts';
import type { PagesEnv, UserProjectRow } from './types.ts';

export const DEFAULT_MAX_HEADLESS_MCP_PROJECT_BYTES = 4 * 1024 * 1024; // 4 MB

const VALID_PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export interface CloudProjectSummary {
  id: string;
  name: string;
  schemaVersion: number;
  strokeCount: number;
  byteSize: number;
  updatedAt: number;
}

export interface RunCloudToolOptions {
  targetProjectId?: string;
}

function failCloud(
  tool: GuratAiToolName,
  errorCode: NonNullable<ToolCallResult['errorCode']>,
  error: string,
): ToolCallResult {
  return {
    ok: false,
    tool,
    executionMode: 'cloud',
    summary: error,
    errorCode,
    error,
  };
}

function projectTooLargeError(projectName: string, byteSize: number, maxBytes: number): string {
  const limitMb = (maxBytes / (1024 * 1024)).toFixed(maxBytes % (1024 * 1024) === 0 ? 0 : 1);
  return (
    `Project "${projectName}" is ${byteSize} bytes, which exceeds the ${maxBytes}-byte ` +
    `(${limitMb} MB) headless cloud MCP limit. Open this project in a Gurat browser tab ` +
    `to edit it in Live mode on your device.`
  );
}

function inferProjectSchemaVersion(project: GuratProject): 3 | 4 | 5 {
  const hasV5 =
    project.comic !== undefined ||
    project.canvases.some((c) => c.layers.some((l) => l.planePaint !== undefined)) ||
    project.strokes.some(
      (s) =>
        s.pixelPaint !== undefined ||
        s.points.some((p) => typeof p.vectorAnchor === 'string' && p.vectorAnchor.length > 0),
    );
  if (hasV5) return 5;

  const hasV4 =
    project.measurement !== undefined ||
    Boolean(project.annotations && project.annotations.length > 0) ||
    project.drawingGuides !== undefined ||
    Boolean(project.stencils && project.stencils.length > 0) ||
    Boolean(project.volumes && project.volumes.length > 0) ||
    Boolean(project.assetDefinitions && project.assetDefinitions.length > 0) ||
    Boolean(project.assetInstances && project.assetInstances.length > 0) ||
    Boolean(project.storyboardShots && project.storyboardShots.length > 0) ||
    Boolean(project.audioMarkers && project.audioMarkers.length > 0);
  return hasV4 ? 4 : 3;
}

function buildProjectR2Key(userId: string, projectId: string): string {
  return `users/${userId}/projects/${projectId}/project.gurat`;
}

export function resolveMaxHeadlessMcpProjectBytes(env: PagesEnv): number {
  const raw = env.MAX_HEADLESS_MCP_PROJECT_BYTES;
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.floor(parsed);
    }
  }
  return DEFAULT_MAX_HEADLESS_MCP_PROJECT_BYTES;
}

async function queryUserProjectRows(env: PagesEnv, userId: string): Promise<UserProjectRow[]> {
  if (!env.DB) return [];
  const res = await env.DB.prepare(
    `SELECT id, user_id, name, schema_version, stroke_count, byte_size,
            project_r2_key, thumbnail_r2_key, client_updated_at, created_at, updated_at
     FROM user_projects
     WHERE user_id = ?
     ORDER BY client_updated_at DESC, updated_at DESC
     LIMIT 200`,
  )
    .bind(userId)
    .all<UserProjectRow>();
  return res.results;
}

async function queryProjectRowById(
  env: PagesEnv,
  userId: string,
  projectId: string,
): Promise<UserProjectRow | null> {
  if (!env.DB) return null;
  return env.DB.prepare(
    `SELECT id, user_id, name, schema_version, stroke_count, byte_size,
            project_r2_key, thumbnail_r2_key, client_updated_at, created_at, updated_at
     FROM user_projects
     WHERE user_id = ? AND id = ?`,
  )
    .bind(userId, projectId)
    .first<UserProjectRow>();
}

async function countUserProjects(env: PagesEnv, userId: string): Promise<number> {
  if (!env.DB) return 0;
  const row = await env.DB.prepare(`SELECT COUNT(*) AS total FROM user_projects WHERE user_id = ?`)
    .bind(userId)
    .first<{ total: number }>();
  return typeof row?.total === 'number' && Number.isFinite(row.total) ? row.total : 0;
}

export async function listCloudProjectsForUser(
  env: PagesEnv,
  userId: string,
): Promise<{ ok: true; projects: CloudProjectSummary[] } | { ok: false; error: string }> {
  if (!env.DB) {
    return { ok: false, error: 'Cloud project database is not configured.' };
  }
  const rows = await queryUserProjectRows(env, userId);
  return {
    ok: true,
    projects: rows.map((row) => ({
      id: row.id,
      name: row.name,
      schemaVersion: row.schema_version,
      strokeCount: row.stroke_count,
      byteSize: row.byte_size,
      updatedAt: row.client_updated_at,
    })),
  };
}

async function loadCloudProjectChecked(
  env: PagesEnv,
  row: UserProjectRow,
  maxBytes: number,
  tool: GuratAiToolName,
): Promise<{ ok: true; project: GuratProject } | { ok: false; result: ToolCallResult }> {
  // Enforce size ceiling BEFORE calling ASSETS_BUCKET.get() or JSON.parse().
  if (row.byte_size > maxBytes) {
    return {
      ok: false,
      result: failCloud(
        tool,
        'PROJECT_TOO_LARGE_FOR_HEADLESS',
        projectTooLargeError(row.name, row.byte_size, maxBytes),
      ),
    };
  }

  if (!env.ASSETS_BUCKET) {
    return {
      ok: false,
      result: failCloud(tool, 'EXECUTION_FAILED', 'Cloud project storage is not configured.'),
    };
  }

  const obj = await env.ASSETS_BUCKET.get(row.project_r2_key);
  if (!obj) {
    return {
      ok: false,
      result: failCloud(tool, 'NOT_FOUND', `Cloud project "${row.name}" data is missing from storage.`),
    };
  }

  // Defense in depth when D1 byte_size is stale relative to the stored R2 object.
  if (obj.size > maxBytes) {
    return {
      ok: false,
      result: failCloud(
        tool,
        'PROJECT_TOO_LARGE_FOR_HEADLESS',
        projectTooLargeError(row.name, obj.size, maxBytes),
      ),
    };
  }

  const rawJson = await obj.text();
  const parsed = parseHeadlessProjectJson(rawJson);
  if (!parsed.ok) {
    return {
      ok: false,
      result: failCloud(tool, 'EXECUTION_FAILED', `Failed to parse cloud project: ${parsed.error}`),
    };
  }

  return { ok: true, project: parsed.project };
}

async function persistCloudProject(
  env: PagesEnv,
  userId: string,
  project: GuratProject,
  existingRow: UserProjectRow | null,
  maxBytes: number,
  tool: GuratAiToolName,
): Promise<{ ok: true; row: UserProjectRow } | { ok: false; result: ToolCallResult }> {
  if (!env.DB || !env.ASSETS_BUCKET) {
    return {
      ok: false,
      result: failCloud(tool, 'EXECUTION_FAILED', 'Cloud project storage is not configured.'),
    };
  }

  const serialized = serializeHeadlessProject(project);
  if (!serialized.ok) {
    return {
      ok: false,
      result: failCloud(tool, 'PROJECT_TOO_LARGE_FOR_HEADLESS', serialized.error),
    };
  }
  if (serialized.byteLength > maxBytes) {
    return {
      ok: false,
      result: failCloud(
        tool,
        'PROJECT_TOO_LARGE_FOR_HEADLESS',
        projectTooLargeError(project.name, serialized.byteLength, maxBytes),
      ),
    };
  }

  const projectId = existingRow?.id ?? project.id;
  const projectR2Key = existingRow?.project_r2_key ?? buildProjectR2Key(userId, projectId);
  const name = sanitizeText(project.name, 120) || 'Untitled Sketch';
  const schemaVersion = inferProjectSchemaVersion(project);
  const strokeCount = project.strokes.length;
  const clientUpdatedAt =
    Number.isFinite(project.updatedAt) && project.updatedAt > 0
      ? Math.round(project.updatedAt)
      : Date.now();
  const now = nowSec();
  const isNew = existingRow === null;

  await env.ASSETS_BUCKET.put(projectR2Key, utf8ToBytes(serialized.json), {
    httpMetadata: {
      contentType: 'application/json; charset=utf-8',
      cacheControl: 'private, no-store',
    },
  });

  try {
    await env.DB.prepare(
      `INSERT INTO user_projects
         (id, user_id, name, schema_version, stroke_count, byte_size,
          project_r2_key, thumbnail_r2_key, client_updated_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, id) DO UPDATE SET
         name = excluded.name,
         schema_version = excluded.schema_version,
         stroke_count = excluded.stroke_count,
         byte_size = excluded.byte_size,
         project_r2_key = excluded.project_r2_key,
         thumbnail_r2_key = excluded.thumbnail_r2_key,
         client_updated_at = excluded.client_updated_at,
         updated_at = excluded.updated_at`,
    )
      .bind(
        projectId,
        userId,
        name,
        schemaVersion,
        strokeCount,
        serialized.byteLength,
        projectR2Key,
        existingRow?.thumbnail_r2_key ?? null,
        clientUpdatedAt,
        existingRow?.created_at ?? now,
        now,
      )
      .run();
  } catch (err) {
    if (isNew) {
      await env.ASSETS_BUCKET.delete(projectR2Key).catch(() => {});
    }
    throw err;
  }

  return {
    ok: true,
    row: {
      id: projectId,
      user_id: userId,
      name,
      schema_version: schemaVersion,
      stroke_count: strokeCount,
      byte_size: serialized.byteLength,
      project_r2_key: projectR2Key,
      thumbnail_r2_key: existingRow?.thumbnail_r2_key ?? null,
      client_updated_at: clientUpdatedAt,
      created_at: existingRow?.created_at ?? now,
      updated_at: now,
    },
  };
}

const READ_ONLY_CLOUD_TOOLS = new Set<GuratAiToolName>([
  'get_gurat_capabilities',
  'inspect_scene',
  'capture_viewport',
  'list_brushes',
  'get_object_details',
  'export_artwork',
]);

async function handleManageProjectsCloud(
  env: PagesEnv,
  userId: string,
  args: Record<string, unknown>,
  maxBytes: number,
  targetProjectId?: string,
): Promise<ToolCallResult> {
  const action = args.action as string;

  if (action === 'list_cloud') {
    const listed = await listCloudProjectsForUser(env, userId);
    if (!listed.ok) {
      return failCloud('manage_projects', 'EXECUTION_FAILED', listed.error);
    }
    return {
      ok: true,
      tool: 'manage_projects',
      executionMode: 'cloud',
      summary: `Listed ${listed.projects.length} cloud project(s).`,
      data: { projects: listed.projects },
    };
  }

  if (action === 'create') {
    const count = await countUserProjects(env, userId);
    if (count >= MAX_CLOUD_PROJECTS_PER_USER) {
      return failCloud(
        'manage_projects',
        'FORBIDDEN',
        `Cloud project limit reached (max ${MAX_CLOUD_PROJECTS_PER_USER} projects per account).`,
      );
    }
    const name = sanitizeText(args.name, 120) || 'Untitled Sketch';
    const templateId = typeof args.templateId === 'string' ? args.templateId : 'blank-3d';
    const projectId = `proj-${generateUuid()}`;
    const created = createHeadlessProjectFromTemplate(projectId, name, templateId);
    created.updatedAt = Date.now();
    const saved = await persistCloudProject(env, userId, created, null, maxBytes, 'manage_projects');
    if (!saved.ok) return saved.result;
    return {
      ok: true,
      tool: 'manage_projects',
      executionMode: 'cloud',
      summary: `Created cloud project "${saved.row.name}".`,
      data: {
        projectId: saved.row.id,
        name: saved.row.name,
        templateId,
        strokeCount: saved.row.stroke_count,
        byteSize: saved.row.byte_size,
      },
      diff: { createdIds: [saved.row.id] },
    };
  }

  if (action === 'open') {
    const requestedId = typeof args.projectId === 'string' ? args.projectId : targetProjectId ?? '';
    if (!VALID_PROJECT_ID_RE.test(requestedId)) {
      return failCloud('manage_projects', 'INVALID_ARGS', 'A valid projectId is required to open a cloud project.');
    }
    const row = await queryProjectRowById(env, userId, requestedId);
    if (!row) {
      return failCloud('manage_projects', 'NOT_FOUND', `Cloud project "${requestedId}" was not found.`);
    }
    const loaded = await loadCloudProjectChecked(env, row, maxBytes, 'manage_projects');
    if (!loaded.ok) return loaded.result;
    return {
      ok: true,
      tool: 'manage_projects',
      executionMode: 'cloud',
      summary: `Opened cloud project "${loaded.project.name}".`,
      data: {
        projectId: row.id,
        name: loaded.project.name,
        schemaVersion: row.schema_version,
        strokeCount: loaded.project.strokes.length,
        byteSize: row.byte_size,
      },
    };
  }

  if (action === 'rename') {
    const name = sanitizeText(args.name, 120);
    if (!name) {
      return failCloud('manage_projects', 'INVALID_ARGS', 'rename requires a non-empty name.');
    }
    const explicitId = typeof args.projectId === 'string' ? args.projectId : targetProjectId;
    let row: UserProjectRow | null;
    if (explicitId !== undefined) {
      if (!VALID_PROJECT_ID_RE.test(explicitId)) {
        return failCloud('manage_projects', 'INVALID_ARGS', 'Invalid projectId.');
      }
      row = await queryProjectRowById(env, userId, explicitId);
    } else {
      const rows = await queryUserProjectRows(env, userId);
      row = rows[0] ?? null;
    }
    if (!row) {
      return failCloud('manage_projects', 'NOT_FOUND', 'No matching cloud project was found to rename.');
    }
    const loaded = await loadCloudProjectChecked(env, row, maxBytes, 'manage_projects');
    if (!loaded.ok) return loaded.result;
    loaded.project.name = name;
    loaded.project.updatedAt = Date.now();
    const saved = await persistCloudProject(env, userId, loaded.project, row, maxBytes, 'manage_projects');
    if (!saved.ok) return saved.result;
    return {
      ok: true,
      tool: 'manage_projects',
      executionMode: 'cloud',
      summary: `Renamed cloud project to "${name}".`,
      data: { projectId: saved.row.id, name: saved.row.name },
      diff: { updatedIds: [saved.row.id] },
    };
  }

  if (action === 'save') {
    const explicitId = typeof args.projectId === 'string' ? args.projectId : targetProjectId;
    let row: UserProjectRow | null;
    if (explicitId !== undefined) {
      if (!VALID_PROJECT_ID_RE.test(explicitId)) {
        return failCloud('manage_projects', 'INVALID_ARGS', 'Invalid projectId.');
      }
      row = await queryProjectRowById(env, userId, explicitId);
    } else {
      const rows = await queryUserProjectRows(env, userId);
      row = rows[0] ?? null;
    }
    if (!row) {
      return failCloud('manage_projects', 'NOT_FOUND', 'No matching cloud project was found to save.');
    }
    const loaded = await loadCloudProjectChecked(env, row, maxBytes, 'manage_projects');
    if (!loaded.ok) return loaded.result;
    loaded.project.updatedAt = Date.now();
    const saved = await persistCloudProject(env, userId, loaded.project, row, maxBytes, 'manage_projects');
    if (!saved.ok) return saved.result;
    return {
      ok: true,
      tool: 'manage_projects',
      executionMode: 'cloud',
      summary: `Saved cloud project "${saved.row.name}".`,
      data: { projectId: saved.row.id, name: saved.row.name, byteSize: saved.row.byte_size },
    };
  }

  return failCloud('manage_projects', 'INVALID_ARGS', `Unsupported action "${action}".`);
}

export async function runCloudTool(
  env: PagesEnv,
  userId: string,
  tool: GuratAiToolName,
  rawArgs: unknown,
  options: RunCloudToolOptions = {},
): Promise<ToolCallResult> {
  if (!env.DB || !env.ASSETS_BUCKET) {
    return failCloud(tool, 'EXECUTION_FAILED', 'Cloud project storage is not configured.');
  }

  const validation = validateToolArgs(tool, rawArgs ?? {});
  if (!validation.ok) {
    return failCloud(tool, validation.errorCode, validation.error);
  }
  const args = validation.value;
  const maxBytes = resolveMaxHeadlessMcpProjectBytes(env);

  if (tool === 'get_gurat_capabilities') {
    const dummy = createHeadlessProjectFromTemplate('ephemeral-capabilities', 'Untitled Sketch', 'blank-3d');
    const out = await executeHeadlessTool(dummy, tool, args, { mode: 'cloud' });
    return { ...out.result, executionMode: 'cloud' };
  }

  if (tool === 'capture_viewport') {
    return failCloud(
      tool,
      'REQUIRES_LIVE_BROWSER',
      'capture_viewport requires a live Gurat browser tab connected to render WebGL frames.',
    );
  }

  if (tool === 'manage_projects') {
    return handleManageProjectsCloud(env, userId, args, maxBytes, options.targetProjectId);
  }

  let existingRow: UserProjectRow | null = null;
  if (options.targetProjectId !== undefined) {
    if (!VALID_PROJECT_ID_RE.test(options.targetProjectId)) {
      return failCloud(tool, 'INVALID_ARGS', 'Invalid projectId.');
    }
    existingRow = await queryProjectRowById(env, userId, options.targetProjectId);
    if (!existingRow) {
      return failCloud(tool, 'NOT_FOUND', `Cloud project "${options.targetProjectId}" was not found.`);
    }
  } else {
    const rows = await queryUserProjectRows(env, userId);
    existingRow = rows[0] ?? null;
  }

  let project: GuratProject;
  if (existingRow) {
    const loaded = await loadCloudProjectChecked(env, existingRow, maxBytes, tool);
    if (!loaded.ok) return loaded.result;
    project = loaded.project;
  } else if (READ_ONLY_CLOUD_TOOLS.has(tool) || tool === 'undo_redo') {
    project = createHeadlessProjectFromTemplate('ephemeral-empty', 'Untitled Sketch', 'blank-3d');
  } else {
    const count = await countUserProjects(env, userId);
    if (count >= MAX_CLOUD_PROJECTS_PER_USER) {
      return failCloud(
        tool,
        'FORBIDDEN',
        `Cloud project limit reached (max ${MAX_CLOUD_PROJECTS_PER_USER} projects per account).`,
      );
    }
    project = createHeadlessProjectFromTemplate(`proj-${generateUuid()}`, 'Untitled Sketch', 'blank-3d');
  }

  const execOut = await executeHeadlessTool(project, tool, args, { mode: 'cloud' });
  if (!execOut.result.ok) {
    return { ...execOut.result, executionMode: 'cloud' };
  }

  if (execOut.changed) {
    execOut.project.updatedAt = Date.now();
    const saved = await persistCloudProject(env, userId, execOut.project, existingRow, maxBytes, tool);
    if (!saved.ok) return saved.result;
  }

  return { ...execOut.result, executionMode: 'cloud' };
}
