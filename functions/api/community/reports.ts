import { getSessionUser } from '../_lib/auth.ts';
import {
  checkRateLimit,
  errorResponse,
  generateUuid,
  jsonResponse,
  readJsonBody,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import type {
  ContentReportReason,
  ContentReportTargetType,
  PagesContext,
} from '../_lib/types.ts';

const CONTROL_CHARS_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
const MAX_DETAILS_LEN = 400;
const ALLOWED_REASONS = new Set<ContentReportReason>([
  'spam',
  'copyright',
  'inappropriate',
  'broken',
  'other',
]);

function isValidReason(raw: unknown): raw is ContentReportReason {
  return typeof raw === 'string' && ALLOWED_REASONS.has(raw as ContentReportReason);
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;
  if (!env.DB) return errorResponse('Backend database is not configured.', 503);

  const user = await getSessionUser(request, env);
  if (!user) return errorResponse('Authentication required.', 401);

  const limit = await checkRateLimit(env.DB, `community_reports:${user.id}`, 10, 600);
  if (!limit.allowed) {
    return errorResponse(
      'Too many content reports submitted. Please try again later.',
      429,
      undefined,
      { 'Retry-After': String(limit.retryAfterSec) },
    );
  }

  const body = await readJsonBody<{
    targetType?: unknown;
    targetId?: unknown;
    reason?: unknown;
    details?: unknown;
  }>(request);
  if (!body) return errorResponse('Invalid JSON payload.', 400);

  if (body.targetType !== 'artwork' && body.targetType !== 'brush') {
    return errorResponse('targetType must be "artwork" or "brush".', 400);
  }
  const targetType: ContentReportTargetType = body.targetType;

  const targetId = typeof body.targetId === 'string' ? body.targetId.trim() : '';
  if (!targetId || targetId.length > 128) {
    return errorResponse('Valid targetId is required.', 400);
  }

  if (!isValidReason(body.reason)) {
    return errorResponse(
      'reason must be one of: spam, copyright, inappropriate, broken, other.',
      400,
    );
  }
  const reason: ContentReportReason = body.reason;

  let details: string | null = null;
  if (body.details !== undefined && body.details !== null) {
    if (typeof body.details !== 'string') {
      return errorResponse('details must be a string.', 400);
    }
    const cleaned = body.details.replace(CONTROL_CHARS_RE, '').trim();
    if (cleaned.length > MAX_DETAILS_LEN) {
      return errorResponse(`details must be ${MAX_DETAILS_LEN} characters or fewer.`, 400);
    }
    details = cleaned.length > 0 ? cleaned : null;
  }

  // Verify reported content exists before recording a moderation report.
  const target =
    targetType === 'artwork'
      ? await env.DB.prepare(`SELECT id FROM community_artworks WHERE id = ?`)
          .bind(targetId)
          .first<{ id: string }>()
      : await env.DB.prepare(`SELECT id FROM community_brushes WHERE id = ?`)
          .bind(targetId)
          .first<{ id: string }>();

  if (!target) {
    return errorResponse(`${targetType === 'artwork' ? 'Artwork' : 'Brush'} not found.`, 404);
  }

  // Prevent duplicate spam reports from the same user for the same item.
  const existing = await env.DB.prepare(
    `SELECT id, status, created_at
     FROM content_reports
     WHERE reporter_id = ? AND target_type = ? AND target_id = ?`,
  )
    .bind(user.id, targetType, targetId)
    .first<{ id: string; status: string; created_at: string }>();

  if (existing) {
    return jsonResponse(
      {
        ok: true,
        alreadyReported: true,
        reportId: existing.id,
        status: existing.status,
      },
      200,
      { 'Cache-Control': 'private, no-store' },
    );
  }

  const reportId = generateUuid();
  const createdAt = new Date().toISOString();

  try {
    await env.DB.prepare(
      `INSERT INTO content_reports (
         id, reporter_id, target_type, target_id, reason, details, status, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`,
    )
      .bind(reportId, user.id, targetType, targetId, reason, details, createdAt)
      .run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('unique')) {
      return jsonResponse(
        {
          ok: true,
          alreadyReported: true,
        },
        200,
        { 'Cache-Control': 'private, no-store' },
      );
    }
    throw err;
  }

  return jsonResponse(
    {
      ok: true,
      alreadyReported: false,
      report: {
        id: reportId,
        targetType,
        targetId,
        reason,
        details,
        status: 'open',
        createdAt,
      },
    },
    201,
    { 'Cache-Control': 'private, no-store' },
  );
}
