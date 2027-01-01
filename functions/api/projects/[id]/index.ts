import { getSessionUser } from '../../_lib/auth.ts';
import { deleteR2KeysSafe } from '../../_lib/community.ts';
import {
  checkRateLimit,
  decodeBase64DataUrlToBytes,
  errorResponse,
  jsonResponse,
  MAX_CLOUD_PROJECT_BYTES,
  MAX_CLOUD_PROJECTS_PER_USER,
  MAX_IMAGE_BYTES,
  nowSec,
  readJsonBody,
  sanitizeText,
  utf8ToBytes,
  validateCsrfOrigin,
} from '../../_lib/security.ts';
import type { PagesContext, UserProjectRow } from '../../_lib/types.ts';
import { serializeCloudProject } from '../index.ts';

const VALID_PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

function parseProjectId(raw: string | string[] | undefined): string | null {
  const id = Array.isArray(raw) ? raw[0] : raw;
  if (!id || !VALID_PROJECT_ID_RE.test(id)) return null;
  return id;
}

function validateCloudProjectPayload(
  rawJson: unknown,
): { ok: true; json: string; byteLength: number; schemaVersion: number; strokeCount: number } | { ok: false; error: string } {
  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    return { ok: false, error: 'Project JSON payload is required.' };
  }
  const bytes = utf8ToBytes(rawJson);
  if (bytes.byteLength > MAX_CLOUD_PROJECT_BYTES) {
    return {
      ok: false,
      error: `Project exceeds ${Math.round(MAX_CLOUD_PROJECT_BYTES / (1024 * 1024))} MB cloud sync limit.`,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Project payload is not valid JSON.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Project payload must be a JSON object.' };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.app !== 'gurat') {
    return { ok: false, error: 'Project payload must have app === "gurat".' };
  }
  const schemaVersion = typeof obj.schemaVersion === 'number' ? obj.schemaVersion : 0;
  if (!Number.isSafeInteger(schemaVersion) || schemaVersion < 1 || schemaVersion > 5) {
    return { ok: false, error: 'Unsupported Gurat schemaVersion.' };
  }
  if (!Array.isArray(obj.strokes) || !Array.isArray(obj.groups)) {
    return { ok: false, error: 'Project payload must include strokes and groups arrays.' };
  }
  return {
    ok: true,
    json: rawJson,
    byteLength: bytes.byteLength,
    schemaVersion,
    strokeCount: obj.strokes.length,
  };
}

export async function onRequestGet({ request, env, params }: PagesContext): Promise<Response> {
  if (!env.DB || !env.ASSETS_BUCKET) {
    return errorResponse('Cloud project storage is not configured.', 503);
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return errorResponse('Authentication required.', 401);
  }

  const projectId = parseProjectId(params.id);
  if (!projectId) {
    return errorResponse('Invalid project ID.', 400);
  }

  const row = await env.DB.prepare(
    `SELECT id, user_id, name, schema_version, stroke_count, byte_size,
            project_r2_key, thumbnail_r2_key, client_updated_at, created_at, updated_at
     FROM user_projects
     WHERE user_id = ? AND id = ?`,
  )
    .bind(user.id, projectId)
    .first<UserProjectRow>();

  if (!row) {
    return errorResponse('Cloud project not found.', 404);
  }

  const obj = await env.ASSETS_BUCKET.get(row.project_r2_key);
  if (!obj) {
    return errorResponse('Cloud project data is missing from storage.', 404);
  }

  const projectJson = await obj.text();
  return jsonResponse({
    project: serializeCloudProject(row),
    projectJson,
  });
}

export async function onRequestPut({ request, env, params }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;

  if (!env.DB || !env.ASSETS_BUCKET) {
    return errorResponse('Cloud project storage is not configured.', 503);
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return errorResponse('Authentication required.', 401);
  }

  const projectId = parseProjectId(params.id);
  if (!projectId) {
    return errorResponse('Invalid project ID.', 400);
  }

  const rate = await checkRateLimit(env.DB, `cloud_project_save:${user.id}`, 120, 600);
  if (!rate.allowed) {
    return errorResponse('Too many cloud sync writes. Please retry shortly.', 429, undefined, {
      'Retry-After': String(rate.retryAfterSec),
    });
  }

  const body = await readJsonBody<{
    name?: unknown;
    projectJson?: unknown;
    thumbnailDataUrl?: unknown;
    clientUpdatedAt?: unknown;
  }>(request);
  if (!body) {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const name = sanitizeText(body.name, 120) || 'Untitled Sketch';
  const validated = validateCloudProjectPayload(body.projectJson);
  if (!validated.ok) {
    return errorResponse(validated.error, 400);
  }

  let thumbnailDecoded: { bytes: Uint8Array<ArrayBuffer>; contentType: string; ext: string } | null =
    null;
  if (typeof body.thumbnailDataUrl === 'string' && body.thumbnailDataUrl.trim().length > 0) {
    const decoded = decodeBase64DataUrlToBytes(body.thumbnailDataUrl, MAX_IMAGE_BYTES);
    if (!decoded) {
      return errorResponse('Invalid thumbnail image (must be PNG, JPEG, or WebP up to 2 MB).', 400);
    }
    thumbnailDecoded = decoded;
  }

  const rawClientUpdatedAt = Number(body.clientUpdatedAt);
  const clientUpdatedAt =
    Number.isFinite(rawClientUpdatedAt) && rawClientUpdatedAt > 0
      ? Math.round(rawClientUpdatedAt)
      : Date.now();

  const existing = await env.DB.prepare(
    `SELECT id, user_id, name, schema_version, stroke_count, byte_size,
            project_r2_key, thumbnail_r2_key, client_updated_at, created_at, updated_at
     FROM user_projects
     WHERE user_id = ? AND id = ?`,
  )
    .bind(user.id, projectId)
    .first<UserProjectRow>();

  if (!existing) {
    const countRow = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM user_projects WHERE user_id = ?`,
    )
      .bind(user.id)
      .first<{ total: number }>();

    if ((countRow?.total ?? 0) >= MAX_CLOUD_PROJECTS_PER_USER) {
      return errorResponse(
        `Cloud project limit reached (max ${MAX_CLOUD_PROJECTS_PER_USER} projects per account).`,
        403,
      );
    }
  }

  const projectR2Key = `users/${user.id}/projects/${projectId}/project.gurat`;
  let thumbnailR2Key = existing?.thumbnail_r2_key ?? null;
  const newlyWrittenKeys: string[] = [];

  try {
    await env.ASSETS_BUCKET.put(projectR2Key, utf8ToBytes(validated.json), {
      httpMetadata: {
        contentType: 'application/json; charset=utf-8',
        cacheControl: 'private, no-store',
      },
    });
    if (!existing) {
      newlyWrittenKeys.push(projectR2Key);
    }

    if (thumbnailDecoded) {
      const nextThumbKey = `users/${user.id}/projects/${projectId}/thumbnail.${thumbnailDecoded.ext}`;
      await env.ASSETS_BUCKET.put(nextThumbKey, thumbnailDecoded.bytes, {
        httpMetadata: {
          contentType: thumbnailDecoded.contentType,
          cacheControl: 'private, max-age=3600',
        },
      });
      if (nextThumbKey !== existing?.thumbnail_r2_key) {
        newlyWrittenKeys.push(nextThumbKey);
      }
      thumbnailR2Key = nextThumbKey;
    }

    const now = nowSec();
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
        user.id,
        name,
        validated.schemaVersion,
        validated.strokeCount,
        validated.byteLength,
        projectR2Key,
        thumbnailR2Key,
        clientUpdatedAt,
        existing?.created_at ?? now,
        now,
      )
      .run();

    // Clean up replaced thumbnail key if format changed
    if (
      existing?.thumbnail_r2_key &&
      thumbnailR2Key &&
      existing.thumbnail_r2_key !== thumbnailR2Key
    ) {
      await deleteR2KeysSafe(env.ASSETS_BUCKET, [existing.thumbnail_r2_key]);
    }

    const savedRow: UserProjectRow = {
      id: projectId,
      user_id: user.id,
      name,
      schema_version: validated.schemaVersion,
      stroke_count: validated.strokeCount,
      byte_size: validated.byteLength,
      project_r2_key: projectR2Key,
      thumbnail_r2_key: thumbnailR2Key,
      client_updated_at: clientUpdatedAt,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };

    return jsonResponse({ project: serializeCloudProject(savedRow) }, 200);
  } catch (err) {
    if (newlyWrittenKeys.length > 0) {
      await deleteR2KeysSafe(env.ASSETS_BUCKET, newlyWrittenKeys);
    }
    throw err;
  }
}

export async function onRequestDelete({ request, env, params }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;

  if (!env.DB || !env.ASSETS_BUCKET) {
    return errorResponse('Cloud project storage is not configured.', 503);
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return errorResponse('Authentication required.', 401);
  }

  const projectId = parseProjectId(params.id);
  if (!projectId) {
    return errorResponse('Invalid project ID.', 400);
  }

  const existing = await env.DB.prepare(
    `SELECT id, user_id, project_r2_key, thumbnail_r2_key
     FROM user_projects
     WHERE user_id = ? AND id = ?`,
  )
    .bind(user.id, projectId)
    .first<Pick<UserProjectRow, 'id' | 'user_id' | 'project_r2_key' | 'thumbnail_r2_key'>>();

  if (!existing) {
    return errorResponse('Cloud project not found.', 404);
  }

  await env.DB.prepare(`DELETE FROM user_projects WHERE user_id = ? AND id = ?`)
    .bind(user.id, projectId)
    .run();

  const keys = [existing.project_r2_key];
  if (existing.thumbnail_r2_key) keys.push(existing.thumbnail_r2_key);
  await deleteR2KeysSafe(env.ASSETS_BUCKET, keys);

  return jsonResponse({ deleted: true, id: projectId }, 200);
}
