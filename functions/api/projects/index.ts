import { getSessionUser } from '../_lib/auth.ts';
import { errorResponse, jsonResponse } from '../_lib/security.ts';
import { toIsoFromUnixSec, type PagesContext, type UserProjectRow } from '../_lib/types.ts';

export interface SerializedCloudProject {
  id: string;
  name: string;
  schemaVersion: number;
  strokeCount: number;
  byteSize: number;
  updatedAt: number;
  syncedAt: string;
  thumbnailUrl: string | null;
}

export function serializeCloudProject(row: UserProjectRow): SerializedCloudProject {
  return {
    id: row.id,
    name: row.name,
    schemaVersion: row.schema_version,
    strokeCount: row.stroke_count,
    byteSize: row.byte_size,
    updatedAt: row.client_updated_at,
    syncedAt: toIsoFromUnixSec(row.updated_at),
    thumbnailUrl: row.thumbnail_r2_key
      ? `/api/projects/${encodeURIComponent(row.id)}/thumbnail?v=${row.updated_at}`
      : null,
  };
}

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  if (!env.DB) {
    return errorResponse('Backend database is not configured.', 503);
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return errorResponse('Authentication required.', 401);
  }

  const res = await env.DB.prepare(
    `SELECT id, user_id, name, schema_version, stroke_count, byte_size,
            project_r2_key, thumbnail_r2_key, client_updated_at, created_at, updated_at
     FROM user_projects
     WHERE user_id = ?
     ORDER BY client_updated_at DESC, updated_at DESC
     LIMIT 200`,
  )
    .bind(user.id)
    .all<UserProjectRow>();

  return jsonResponse({
    projects: res.results.map(serializeCloudProject),
  });
}
