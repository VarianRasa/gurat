# Gurat Mega Brush Studio & Cloudflare Full-Stack Community Hub — Implementation Plan

- **Spec:** `docs/superpowers/specs/2026-12-30-mega-brush-studio-and-community-design.md`
- **Branch / Worktree:** `feat/mega-brush-and-community` (`E:\BIGprojek\gurat\.worktrees\mega-brush-and-community`)
- **Strategy:** Subagent-driven TDD in 5 focused tasks across Phase A (Mega 3D Brush Engine + Custom Brush Studio) and Phase B (Cloudflare Full-Stack Auth + D1/R2 + Payments + Community Hub UI), followed by independent whole-branch security & code review, live browser QA (`agent-browser`), D1/R2 provisioning, merge, push, and live Cloudflare Pages deploy.

---

## Task 1 (Phase A1): 16 Procedural Grains, Per-Vertex Pressure Opacity, 48 Built-in Brushes & Dynamic `BrushRegistry`
- **Files:**
  - Modify: `src/engine/core/types.ts` (expand `GrainTextureId` to 16 grains; add `CustomBrushDefinition`, `BrushCategory` = 8 categories, optional `customBrushes?: CustomBrushDefinition[]` on `GuratProject`)
  - Modify: `src/engine/brushes/BrushTextureFactory.ts` (add 7 new seeded procedural `DataTexture` grains: `pastel`, `chalk`, `ink-wash`, `sponge`, `hatch`, `fur`, `cloud`; add `getCustomTipTexture(dataUrl)` cache with safe validation & `dispose()`)
  - Modify: `src/engine/brushes/BrushPresets.ts` (expand from 18 to **48 built-in 3D brushes** across 7 built-in categories: `sketch` 8, `ink` 7, `paint` 9, `marker` 6, `sculpt` 6, `nature` 6, `pattern` 6; add `pressureSizeInfluence` & `pressureOpacityInfluence`)
  - Create: `src/engine/brushes/BrushRegistry.ts` (unified lookup across built-in presets + user global custom brushes + project-scoped embedded custom brushes; reactive listener support; safe fallback to `technical-pen`)
  - Modify: `src/engine/brushes/ParallelTransport.ts`, `src/engine/brushes/StrokeGeometryBuilder.ts`, `src/engine/brushes/DynamicStrokeBuffer.ts`, `src/engine/brushes/StrokeMaterialFactory.ts` (support `pressureSizeInfluence`, per-vertex `aOpacity` attribute for `pressureOpacityInfluence`, custom tip texture lookup, and `BrushRegistry` lookup)
  - Modify: `src/storage/BrushSerializer.ts` (NEW: strict `.guratbrush` JSON v1 serializer/validator with `SAFE_REFERENCE_IMAGE_DATA_URL` & 256 KB tip cap)
  - Modify: `src/storage/ProjectStore.ts` (upgrade IndexedDB `gurat-db` version 1 -> 2 adding `custom-brushes` store without losing existing projects; add `listCustomBrushes`, `saveCustomBrush`, `deleteCustomBrush`)
  - Modify: `src/storage/GuratSerializer.ts` & `src/engine/core/GuratEngine.ts` (persist/hydrate project-scoped `customBrushes` in `.gurat` v3; wire `BrushRegistry` into `GuratEngine` + `EngineSnapshot.customBrushes`)
  - Create: `tests/engine/brushes/mega-brush-engine.test.ts`

## Task 2 (Phase A2): Custom Brush Studio UI (`CustomBrushModal`) & Upgraded `BrushLibraryPopover`
- **Files:**
  - Create: `src/ui/components/CustomBrushModal.tsx` (interactive live canvas scratch pad, full parametric editor: profile `Flat Ribbon | Textured Ribbon | 3D Round Tube | 3D Oval Tube | 3D Square Bevel | Scatter`, 16 grains + custom PNG/WebP tip upload with auto-downscale `<= 256px`, material mode, size/opacity/taper/nib/pressure/spacing/jitter, Save to IndexedDB, Export/Import `.guratbrush`, Duplicate, Delete, optional `Publish to Community` trigger)
  - Modify: `src/ui/components/BrushLibraryPopover.tsx` (all 8 categories including `Custom`, search input, `+ Custom Brush` button, `Import .guratbrush`, quick Edit/Duplicate/Export/Delete on custom brushes, zero em dashes, WCAG AA contrast in Light & Dark)
  - Modify: `src/App.tsx` (hydrate IndexedDB `custom-brushes` into `BrushRegistry` on boot, mount `CustomBrushModal`, wire `BrushRegistry` sync)
  - Create: `tests/ui/custom-brush-studio.test.tsx`

## Task 3 (Phase B1): Cloudflare Full-Stack Backend (D1 Schema, Hardened Auth, OAuth PKCE, Community API, R2 Gating, Stripe & Midtrans Webhooks)
- **Files:**
  - Create: `migrations/0001_init.sql` (all 11 D1 tables + indexes)
  - Modify: `wrangler.jsonc` (configure D1 binding `DB`, R2 binding `ASSETS_BUCKET`, default `ENABLE_SANDBOX_PAYMENTS: "true"` var — database_id populated on provisioning)
  - Modify: `public/_headers` (hardened security headers + CSP preserving WebGL/blob/data URLs)
  - Create: `functions/api/_lib/types.ts`, `functions/api/_lib/security.ts` (PBKDF2-SHA256 100k iter + salt + timing-safe compare, SHA-256 session tokens, `HttpOnly; Secure; SameSite=Lax` cookies, CSRF Origin guard, D1 sliding-window rate limiter, HMAC-SHA256 OAuth state/PKCE cookie, input validators)
  - Create: `functions/api/_lib/auth.ts` (session lookup, requireUser, OAuth linking guard refusing unverified email collisions)
  - Create: `functions/api/_lib/payments.ts` (30-Day Creator Pass ledger math, Stripe Checkout + HMAC-SHA256 webhook verifier, Midtrans Snap + SHA-512 webhook verifier, Sandbox Test Pass with cutover policy `provider !== 'sandbox' || ENABLE_SANDBOX_PAYMENTS === 'true'`)
  - Create: `functions/api/auth/providers.ts`, `register.ts`, `login.ts`, `logout.ts`, `me.ts`, `google/start.ts`, `google/callback.ts`, `github/start.ts`, `github/callback.ts`
  - Create: `functions/api/community/artworks/index.ts` (GET list w/ search/filter/entitlement + POST publish w/ quota & dual preview/private thumbnail), `[id]/index.ts` (GET/PATCH/DELETE + R2 orphan cleanup), `[id]/download.ts` (403 gated), `[id]/thumbnail.ts` (403 gated full thumb), `[id]/preview.ts` (public teaser)
  - Create: `functions/api/community/brushes/index.ts` (GET/POST), `[id]/index.ts` (GET/PATCH/DELETE), `[id]/download.ts` (403 gated), `[id]/preview.ts`
  - Create: `functions/api/community/likes.ts`, `follows.ts`
  - Create: `functions/api/creators/[username].ts` (public profile + tier + artworks + brushes + follow/membership state), `tier.ts` (PUT create/update creator's 30-Day Pass tier)
  - Create: `functions/api/payments/checkout.ts`, `webhooks/stripe.ts`, `webhooks/midtrans.ts`, `memberships.ts` (GET my active memberships + POST cancel)
  - Create: `tests/backend/auth-and-security.test.ts` & `tests/backend/community-and-payments.test.ts` (comprehensive Vitest suites with realistic in-memory D1/R2 mocks testing PBKDF2, session cookies, CSRF rejection, rate limiting, OAuth pre-account-takeover refusal, 403 subscriber gating on thumbnails & downloads, Stripe HMAC-SHA256 & Midtrans SHA-512 webhook verification, Sandbox cutover revocation, and R2 orphan cleanup!)

## Task 4 (Phase B2): Community Client API, Auth Modal, Community Hub, Creator Profiles & Publish Flow
- **Files:**
  - Create: `src/services/communityApi.ts` (typed fetch wrapper with `credentials: 'include'`, graceful offline/unavailable detection so local-first studio works seamlessly even offline)
  - Modify: `src/ui/store/useGuratStore.ts` (add `currentUser`, `authProviders`, `authModalOpen`, `communityOpen`, `publishModalOpen`, `customBrushModalState`, `refreshSession`)
  - Create: `src/ui/components/AuthModal.tsx` (Email+Password Sign In / Register + Google & GitHub OAuth buttons dynamically wired from `/api/auth/providers` with honest status when OAuth keys aren't configured yet)
  - Create: `src/ui/components/CommunityHubModal.tsx` (Discover Artworks, Brushes & Tools, Creator Profile view with Follow + 30-Day Creator Pass subscribe flow + Sandbox/Stripe/Midtrans selector, Creator Studio dashboard to manage tier pricing & published items, 1-click Install Brush to Brush Library & 1-click Open Artwork in 3D Studio, real empty/loading/error states)
  - Create: `src/ui/components/PublishCommunityModal.tsx` (publish current 3D sketch with auto-generated crisp thumbnail + server-safe blurred teaser when `Subscribers Only`, OR publish any Custom Brush; strips third-party locked brushes on free artwork publish)
  - Modify: `src/ui/components/TopBar.tsx` & `src/App.tsx` (compact `Community` button + Account/Sign In button in TopBar + `☰` App Menu links, zero clutter, full Kidal mirroring, mount Auth/Community/Publish modals)
  - Create: `tests/ui/community-and-auth-ui.test.tsx`

## Task 5: Whole-Branch Security & Code Review, Cloudflare D1/R2 Provisioning, Live Browser QA, Merge & Deploy
- Run independent security & code review over full branch diff.
- Fix any Critical/Important findings and verify `npx vitest run`, `npx tsc --noEmit`, `npm run build`, and em-dash scan (`0`).
- Provision Cloudflare D1 (`gurat-db`), apply `migrations/0001_init.sql` to remote D1, provision R2 bucket (`gurat-assets`), bind `DB` + `ASSETS_BUCKET` on Cloudflare Pages project `gurat`.
- Run Live Browser QA (`agent-browser`) across Desktop Light/Dark/Kidal + Mobile `390×844` verifying 48+ brushes, Custom Brush Studio, Community Hub, Auth Modal, and live deployed `/api/auth/providers` & `/api/community/artworks` on `https://gurat.pages.dev/`.
- Merge `feat/mega-brush-and-community` to `main`, prune worktree, push `origin/main`, and verify live production deploy!
