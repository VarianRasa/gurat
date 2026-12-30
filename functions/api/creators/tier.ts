import { getSessionUser } from '../_lib/auth.ts';
import {
  errorResponse,
  generateUuid,
  jsonResponse,
  nowSec,
  readJsonBody,
  sanitizeText,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import { toIsoFromUnixSec, type PagesContext } from '../_lib/types.ts';

export async function onRequestPut({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;
  if (!env.DB) return errorResponse('Backend database is not configured.', 503);

  const user = await getSessionUser(request, env);
  if (!user) return errorResponse('Authentication required.', 401);

  const body = await readJsonBody<{
    title?: unknown;
    description?: unknown;
    priceIdr?: unknown;
    priceUsdCents?: unknown;
    isActive?: unknown;
  }>(request);
  if (!body) return errorResponse('Invalid JSON payload.', 400);

  const title = sanitizeText(body.title, 80);
  if (!title) return errorResponse('Tier title is required.', 400);
  const description = sanitizeText(body.description, 500);

  const priceIdr = Number(body.priceIdr ?? 0);
  const priceUsdCents = Number(body.priceUsdCents ?? 0);
  if (
    !Number.isInteger(priceIdr) ||
    priceIdr < 0 ||
    priceIdr > 100_000_000
  ) {
    return errorResponse('priceIdr must be a non-negative integer.', 400);
  }
  if (
    !Number.isInteger(priceUsdCents) ||
    priceUsdCents < 0 ||
    priceUsdCents > 100_000
  ) {
    return errorResponse('priceUsdCents must be a non-negative integer.', 400);
  }

  const isActive = body.isActive === undefined ? true : Boolean(body.isActive);
  if (isActive && priceIdr === 0 && priceUsdCents === 0) {
    return errorResponse(
      'Active Creator Pass tiers must enable at least IDR or USD pricing.',
      400,
    );
  }

  const existing = await env.DB.prepare(
    `SELECT id FROM creator_tiers WHERE creator_id = ?`,
  )
    .bind(user.id)
    .first<{ id: string }>();

  const id = existing?.id ?? generateUuid();
  const current = nowSec();

  if (existing) {
    await env.DB.prepare(
      `UPDATE creator_tiers
       SET title = ?, description = ?, price_idr = ?, price_usd_cents = ?, is_active = ?, updated_at = ?
       WHERE creator_id = ?`,
    )
      .bind(title, description, priceIdr, priceUsdCents, isActive ? 1 : 0, current, user.id)
      .run();
  } else {
    await env.DB.prepare(
      `INSERT INTO creator_tiers (id, creator_id, title, description, price_idr, price_usd_cents, is_active, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(id, user.id, title, description, priceIdr, priceUsdCents, isActive ? 1 : 0, current)
      .run();
  }

  return jsonResponse({
    tier: {
      id,
      creatorId: user.id,
      title,
      description,
      priceIdr,
      priceUsdCents,
      isActive,
      updatedAt: toIsoFromUnixSec(current),
    },
  });
}
