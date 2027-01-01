// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type {
  D1Database,
  D1PreparedStatement,
  D1Result,
  PagesEnv,
  UserProjectRow,
} from '../../functions/api/_lib/types.ts';
import { onRequestPost as registerPost } from '../../functions/api/auth/register.ts';
import { onRequestGet as listProjectsGet } from '../../functions/api/projects/index.ts';
import {
  onRequestDelete as projectDelete,
  onRequestGet as projectGet,
  onRequestPut as projectPut,
} from '../../functions/api/projects/[id]/index.ts';
import { onRequestGet as projectThumbnailGet } from '../../functions/api/projects/[id]/thumbnail.ts';
import {
  createTestEnv,
  extractCookiePair,
  makeJsonRequest,
  MockD1Database,
} from './_helpers/mockEnv.ts';

class CloudProjectsMockD1 implements D1Database {
  readonly userProjects: UserProjectRow[] = [];

  constructor(readonly base: MockD1Database) {}

  prepare(query: string): D1PreparedStatement {
    const normalized = query.replace(/\s+/g, ' ').trim();
    if (!normalized.includes('user_projects')) {
      return this.base.prepare(query);
    }

    const self = this;
    const makeStatement = (values: unknown[]): D1PreparedStatement => ({
      bind(...nextValues: unknown[]): D1PreparedStatement {
        return makeStatement(nextValues);
      },
      async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
        const res = await self.execProjectsSql<T>(normalized, values);
        const row = res.results[0] ?? null;
        if (row === null) return null;
        if (column !== undefined) {
          return ((row as Record<string, unknown>)[column] ?? null) as T | null;
        }
        return row;
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        return self.execProjectsSql<T>(normalized, values);
      },
      async run(): Promise<D1Result> {
        return self.execProjectsSql(normalized, values);
      },
    });
    return makeStatement([]);
  }

  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    const out: D1Result<T>[] = [];
    for (const stmt of statements) {
      out.push((await stmt.all<T>()) as D1Result<T>);
    }
    return out;
  }

  private async execProjectsSql<T = Record<string, unknown>>(
    sql: string,
    args: unknown[],
  ): Promise<D1Result<T>> {
    if (sql.startsWith('SELECT COUNT(*) AS total FROM user_projects WHERE user_id = ?')) {
      const [userId] = args as [string];
      const total = this.userProjects.filter((p) => p.user_id === userId).length;
      return { results: [{ total } as unknown as T], success: true, meta: { changes: 0 } };
    }

    if (sql.includes('FROM user_projects WHERE user_id = ? AND id = ?')) {
      const [userId, id] = args as [string, string];
      const found = this.userProjects.find((p) => p.user_id === userId && p.id === id);
      return {
        results: found ? [{ ...found } as unknown as T] : [],
        success: true,
        meta: { changes: 0 },
      };
    }

    if (sql.includes('FROM user_projects WHERE user_id = ? ORDER BY')) {
      const [userId] = args as [string];
      const rows = this.userProjects
        .filter((p) => p.user_id === userId)
        .sort((a, b) => b.client_updated_at - a.client_updated_at || b.updated_at - a.updated_at)
        .map((r) => ({ ...r }) as unknown as T);
      return { results: rows, success: true, meta: { changes: 0 } };
    }

    if (sql.startsWith('INSERT INTO user_projects')) {
      const [
        id,
        user_id,
        name,
        schema_version,
        stroke_count,
        byte_size,
        project_r2_key,
        thumbnail_r2_key,
        client_updated_at,
        created_at,
        updated_at,
      ] = args as [
        string,
        string,
        string,
        number,
        number,
        number,
        string,
        string | null,
        number,
        number,
        number,
      ];
      const idx = this.userProjects.findIndex((p) => p.user_id === user_id && p.id === id);
      const next: UserProjectRow = {
        id,
        user_id,
        name,
        schema_version,
        stroke_count,
        byte_size,
        project_r2_key,
        thumbnail_r2_key,
        client_updated_at,
        created_at,
        updated_at,
      };
      if (idx >= 0) {
        this.userProjects[idx] = { ...next, created_at: this.userProjects[idx].created_at };
      } else {
        this.userProjects.push(next);
      }
      return { results: [], success: true, meta: { changes: 1 } };
    }

    if (sql.startsWith('DELETE FROM user_projects WHERE user_id = ? AND id = ?')) {
      const [userId, id] = args as [string, string];
      const before = this.userProjects.length;
      const kept = this.userProjects.filter((p) => !(p.user_id === userId && p.id === id));
      this.userProjects.length = 0;
      this.userProjects.push(...kept);
      return { results: [], success: true, meta: { changes: before - kept.length } };
    }

    throw new Error(`Unhandled user_projects SQL: ${sql}`);
  }
}

const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function makeValidGuratJson(name: string, strokeCount = 1): string {
  return JSON.stringify({
    app: 'gurat',
    schemaVersion: 5,
    id: 'proj-1',
    name,
    groups: [{ id: 'g1', name: 'Layer 1', visible: true, locked: false }],
    strokes: Array.from({ length: strokeCount }, (_, i) => ({ id: `s-${i}` })),
  });
}

async function registerUser(env: PagesEnv, email: string, username: string) {
  const res = await registerPost({
    request: makeJsonRequest('/api/auth/register', 'POST', {
      email,
      username,
      displayName: username,
      password: 'strong-password-123',
    }),
    env,
    params: {},
  });
  expect(res.status).toBe(201);
  return extractCookiePair(res, 'gurat_session');
}

describe('Private Cloud Projects API (/api/projects)', () => {
  it('requires authentication and enforces strict per-user tenant isolation (anti-IDOR)', async () => {
    const { env: baseEnv, db: baseDb, bucket } = createTestEnv();
    const db = new CloudProjectsMockD1(baseDb);
    const env: PagesEnv = { ...baseEnv, DB: db };

    // Anonymous requests must fail with 401
    const unauthList = await listProjectsGet({
      request: new Request('https://gurat.pages.dev/api/projects'),
      env,
      params: {},
    });
    expect(unauthList.status).toBe(401);

    const cookieA = await registerUser(env, 'alice@example.com', 'alice');
    const cookieB = await registerUser(env, 'bob@example.com', 'bob');

    // Alice saves a private project with thumbnail
    const saveA = await projectPut({
      request: makeJsonRequest(
        '/api/projects/shared-id-123',
        'PUT',
        {
          name: 'Alice Secret Comic',
          projectJson: makeValidGuratJson('Alice Secret Comic', 3),
          thumbnailDataUrl: SAMPLE_PNG_DATA_URL,
          clientUpdatedAt: 1700000005000,
        },
        { cookie: cookieA },
      ),
      env,
      params: { id: 'shared-id-123' },
    });
    expect(saveA.status).toBe(200);
    const savedAJson = (await saveA.json()) as {
      project: { id: string; name: string; strokeCount: number; thumbnailUrl: string | null };
    };
    expect(savedAJson.project.name).toBe('Alice Secret Comic');
    expect(savedAJson.project.strokeCount).toBe(3);
    expect(savedAJson.project.thumbnailUrl).toContain('/api/projects/shared-id-123/thumbnail');

    // Bob cannot list, fetch, view thumbnail, or delete Alice's project
    const listB = await listProjectsGet({
      request: new Request('https://gurat.pages.dev/api/projects', { headers: { cookie: cookieB } }),
      env,
      params: {},
    });
    expect(listB.status).toBe(200);
    expect(((await listB.json()) as { projects: unknown[] }).projects).toHaveLength(0);

    const getByBob = await projectGet({
      request: new Request('https://gurat.pages.dev/api/projects/shared-id-123', {
        headers: { cookie: cookieB },
      }),
      env,
      params: { id: 'shared-id-123' },
    });
    expect(getByBob.status).toBe(404);

    const thumbByBob = await projectThumbnailGet({
      request: new Request('https://gurat.pages.dev/api/projects/shared-id-123/thumbnail', {
        headers: { cookie: cookieB },
      }),
      env,
      params: { id: 'shared-id-123' },
    });
    expect(thumbByBob.status).toBe(404);

    const delByBob = await projectDelete({
      request: makeJsonRequest('/api/projects/shared-id-123', 'DELETE', undefined, {
        cookie: cookieB,
      }),
      env,
      params: { id: 'shared-id-123' },
    });
    expect(delByBob.status).toBe(404);

    // Bob can save his own project with the exact same ID without touching Alice's data
    const saveB = await projectPut({
      request: makeJsonRequest(
        '/api/projects/shared-id-123',
        'PUT',
        {
          name: 'Bob Own Sketch',
          projectJson: makeValidGuratJson('Bob Own Sketch', 1),
          clientUpdatedAt: 1700000010000,
        },
        { cookie: cookieB },
      ),
      env,
      params: { id: 'shared-id-123' },
    });
    expect(saveB.status).toBe(200);

    // Alice still gets her own project JSON and thumbnail intact
    const getByAlice = await projectGet({
      request: new Request('https://gurat.pages.dev/api/projects/shared-id-123', {
        headers: { cookie: cookieA },
      }),
      env,
      params: { id: 'shared-id-123' },
    });
    expect(getByAlice.status).toBe(200);
    const aliceBody = (await getByAlice.json()) as {
      project: { name: string };
      projectJson: string;
    };
    expect(aliceBody.project.name).toBe('Alice Secret Comic');
    expect(aliceBody.projectJson).toContain('Alice Secret Comic');

    const thumbByAlice = await projectThumbnailGet({
      request: new Request('https://gurat.pages.dev/api/projects/shared-id-123/thumbnail', {
        headers: { cookie: cookieA },
      }),
      env,
      params: { id: 'shared-id-123' },
    });
    expect(thumbByAlice.status).toBe(200);
    expect(thumbByAlice.headers.get('Content-Type')).toBe('image/png');

    // Deleting Alice's project removes her R2 objects while preserving Bob's
    const objectsBeforeDelete = bucket.objects.size;
    expect(objectsBeforeDelete).toBe(3); // Alice project + Alice thumb + Bob project
    const delByAlice = await projectDelete({
      request: makeJsonRequest('/api/projects/shared-id-123', 'DELETE', undefined, {
        cookie: cookieA,
      }),
      env,
      params: { id: 'shared-id-123' },
    });
    expect(delByAlice.status).toBe(200);
    expect(bucket.objects.size).toBe(1);
  });

  it('rejects invalid project IDs and malformed payloads', async () => {
    const { env: baseEnv, db: baseDb } = createTestEnv();
    const db = new CloudProjectsMockD1(baseDb);
    const env: PagesEnv = { ...baseEnv, DB: db };
    const cookie = await registerUser(env, 'dev@example.com', 'devuser');

    const badId = await projectPut({
      request: makeJsonRequest(
        '/api/projects/bad',
        'PUT',
        { name: 'X', projectJson: makeValidGuratJson('X') },
        { cookie },
      ),
      env,
      params: { id: '../escape' },
    });
    expect(badId.status).toBe(400);

    const badPayload = await projectPut({
      request: makeJsonRequest(
        '/api/projects/valid-1',
        'PUT',
        { name: 'X', projectJson: JSON.stringify({ app: 'other' }) },
        { cookie },
      ),
      env,
      params: { id: 'valid-1' },
    });
    expect(badPayload.status).toBe(400);
  });
});
