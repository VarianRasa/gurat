import { deleteSession } from '../_lib/auth.ts';
import {
  buildClearSessionCookie,
  isSecureRequest,
  jsonResponse,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import type { PagesContext } from '../_lib/types.ts';

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;

  const clearCookie = env.DB
    ? await deleteSession(env.DB, request)
    : buildClearSessionCookie(isSecureRequest(request));

  return jsonResponse({ ok: true }, 200, {
    'Set-Cookie': clearCookie,
  });
}
