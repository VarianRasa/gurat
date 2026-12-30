# Gurat Mega Brush Studio & Cloudflare Full-Stack Community Hub — Design Specification

- **Date:** 2026-12-30
- **Status:** Approved by user (30-Day Creator Pass IDR/USD + 2A Sandbox Test Mode cutover)
- **Stack:** React 19 + TypeScript + Three.js + Tailwind CSS v4 + Zustand + Cloudflare Pages Functions + Cloudflare D1 (SQLite) + Cloudflare R2 (Object Storage)
- **Design Read (`antislop` + `impeccable`):** Operate + Experience 3D studio & creative community, quiet neutral Light/Dark Studio chrome, dial **ENERGY 1 / RHYTHM 2 / MOTION 2**.

---

## 1. Intent & Why
Gurat is already a complete local-first 3D sketching studio deployed on Cloudflare Pages (`https://gurat.pages.dev/`). The user wants to evolve Gurat in two tightly integrated pillars while keeping local-first offline sketching 100% free and usable without login:

1. **Pillar A — Mega 3D Brush Engine (48+ Presets) & Custom Brush Studio:**
   - Give artists the richest variety of 3D sketching, painting, graphic, sculptural, and natural-media brushes in a web 3D studio (pencils, technical pens, fountain/calligraphy ink, charcoal, pastel, watercolor, gouache, oil/impasto, acrylic, marker, airbrush, stipple/hatching, 3D tubes/ribbons/bevels, foliage, clouds, fx/glow).
   - Provide a **Custom Brush Studio** where anyone can craft custom 3D brushes (geometry profile, tip/grain texture, custom uploaded PNG tip stamp, taper, spacing, scatter/jitter, pressure dynamics, material mode), test them live on an interactive scratch pad, save locally in IndexedDB, and **Import / Export `.guratbrush` JSON files** or publish them to the Community Hub.
2. **Pillar B — Cloudflare Full-Stack Secure Auth, Database & Community Hub (Artworks + Brushes + Follow + Creator Subscriptions):**
   - Let artists optionally sign in (Email + Password, Google OAuth, GitHub OAuth) to publish 3D sketches (`.gurat` + high-res thumbnail) and custom brushes (`.guratbrush`) to a **Community Hub**.
   - Visitors can browse, inspect, download, and **1-click import** public brushes directly into the studio or open/clone public 3D artworks.
   - Creators have public profiles with **free Follow** AND optional **Creator Membership / Subscriptions**: creators can mark individual artworks or brushes as **Free (Public)** or **Subscribers Only** and set their monthly subscription tier price (IDR / USD).
   - Payment architecture supports **Stripe** and **Midtrans** with strict server-side webhook signature verification, starting in an explicit Sandbox/Test checkout mode until live Stripe/Midtrans secrets are configured.

---

## 2. Goals, Non-Goals & Anti-Goals
- **Goals:**
  - Zero regression to offline local-first sketching: anonymous users can draw, use all 48+ brushes, create/save/import/export custom brushes locally, and save `.gurat` sketches to IndexedDB without ever creating an account.
  - 48+ distinct built-in 3D brushes across 8 clear categories + full parametric Custom Brush Studio + `.guratbrush` schema v1 with strict validation.
  - Production-grade Cloudflare Full-Stack backend (`functions/api/**` + D1 + R2) that never auto-pauses and serves unlimited free R2 downloads.
  - Hardened authentication security: WebCrypto `PBKDF2-SHA256` (>= 100,000 iterations, 16-byte random salt per user, constant-time compare), opaque 256-bit random session tokens hashed (`SHA-256`) in D1, `HttpOnly; Secure; SameSite=Lax` cookies, CSRF `Origin` validation on all state-changing routes, OAuth 2.0 PKCE + cryptographic `state` cookie for Google & GitHub, D1-backed sliding-window rate limiting on auth routes, strict MIME/size/schema validation on uploads, and 100% server-side entitlement checks for subscriber-only downloads.
  - Modular `PaymentProvider` interface for **Stripe** (HMAC-SHA256 webhook verification) and **Midtrans** (SHA-512 `order_id + status_code + gross_amount + server_key` signature verification) plus explicit Sandbox/Demo mode when live keys are absent.
- **Non-Goals:**
  - Replacing Three.js with a 2D-only canvas library (like `p5.brush`, which cannot produce 3D Three.js meshes).
  - Real-time multiplayer co-editing on the same 3D canvas.
  - Processing real-money payouts/escrow to creators' bank accounts automatically in v1 (v1 tracks verified membership entitlements & payment transaction records cleanly; automated creator payout splits are a future phase).
- **Anti-Goals:**
  - Storing session JWTs/tokens in `localStorage` (vulnerable to XSS).
  - Trusting client-side flags (`isSubscribed: true`) for paid artwork/brush downloads or full-res payloads.
  - Fake community stats, fabricated user avatars/testimonials, or em dashes (`—`) in UI copy.

---

## 3. Approaches Considered
1. **Cloudflare Full-Stack (Selected):** Cloudflare Pages Functions + D1 (SQLite, 5 GB free, never pauses) + R2 (10 GB free, 0 egress download fees) + hardened WebCrypto Email/Password & OAuth 2.0 PKCE (Google/GitHub). Selected by user for best free tier, zero auto-pause, unlimited free download bandwidth, and unified deployment with `gurat.pages.dev`.
2. **Supabase Free (Rejected):** Great built-in Auth & Postgres RLS, but pauses after 7 days of inactivity and caps free storage at 1 GB / 5 GB monthly egress.
3. **Hybrid Supabase + R2 (Rejected):** Splits backend ops across two platforms while retaining Supabase free auto-pause risk.

---

## 4. Phase A Architecture — Mega 3D Brush Engine & Custom Brush Studio

### 4.1 Expanded Procedural Texture & Geometry Engine
- Extend `GrainTextureId` in `src/engine/core/types.ts` from 9 to **16 seeded procedural offline `DataTexture` grains** (zero external network fetches):
  - Existing: `solid`, `pencil`, `charcoal`, `watercolor`, `bristle`, `gouache`, `leaf`, `spray`, `stipple`
  - New: `pastel`, `chalk`, `ink-wash`, `sponge`, `hatch`, `fur`, `cloud`
- Support **Custom Brush Tip / Grain Image (`customTipDataUrl?: string`)**: validated PNG/WebP data URL (`<= 256 KB`, `<= 256×256px` downscaled automatically on import) cached cleanly in `BrushTextureFactory` with proper GPU disposal!
- Extend `BrushPreset` (and `CustomBrushDefinition` schema v1) with richer dynamics:
  - `id`, `name`, `category` (`'sketch' | 'ink' | 'paint' | 'marker' | 'sculpt' | 'nature' | 'pattern' | 'custom'`)
  - `builder`: `'ribbon' | 'tube' | 'textured-ribbon' | 'scatter'`
  - `tubeProfile`: `'round' | 'oval' | 'square-bevel'` (with `tubeSides: 4..16`)
  - `grainTextureId`, `customTipDataUrl?`
  - `defaultMaterialMode`: `'shaded' | 'shadeless' | 'glow' | 'cutout'`
  - `defaultSize`, `defaultOpacity`, `taperStart`, `taperEnd`, `nibAngle?`
  - `pressureSizeInfluence` (`0..1`, applied per point in `ParallelTransport.ts`), `pressureOpacityInfluence` (`0..1`, applied per vertex via `aOpacity` attribute in `StrokeGeometryBuilder.ts` + `StrokeMaterialFactory.ts` so watercolor/pencil/airbrush strokes feather naturally with pen pressure!)
  - `spacing`, `jitterScale`, `jitterRotation`, `jitterOffset`
  - `isBuiltIn?: boolean`, `authorName?: string`, `description?: string`, `createdAt?: number`
- Expand `BRUSH_PRESETS` from 18 to **48 distinct, carefully tuned built-in 3D brushes** across 7 built-in categories (`Sketch & Pencil` 8, `Ink & Calligraphy` 7, `Paint & Oil` 9, `Marker & Airbrush` 6, `3D Sculpt & Tube` 6, `Nature & Organic` 6, `Graphic & FX` 6) + `Custom` category for user-created and imported brushes!
- Add a **Dynamic Brush Registry (`BrushRegistry.ts`)** backed by `BRUSH_PRESETS` + user custom brushes persisted in IndexedDB (`gurat-db` store `custom-brushes`, upgraded cleanly from DB version 1 -> 2 without wiping existing projects!).
  - `GuratEngine` resolves strokes via `BrushRegistry.getBrush(id)` (falling back gracefully to `technical-pen` if an unknown ID is encountered).
  - Embeds referenced custom brush definitions inside `.gurat` v3 `customBrushes?: CustomBrushDefinition[]` as **project-scoped** definitions (opening someone else's `.gurat` renders those strokes accurately without silently polluting the user's global `custom-brushes` library; users can explicitly click `Save to My Brushes` for non-subscriber brushes, and publishing a `free` artwork that references a third-party `subscribers`-only installed brush strips the locked brush definition to prevent paid-brush leakage).

### 4.2 Custom Brush Studio UI (`CustomBrushModal.tsx`) & `.guratbrush` Format
- Opened from `BrushLibraryPopover` (`+ Custom Brush` button or `Edit` / `Duplicate` icon on any brush!).
- Features:
  - **Live Interactive 2D/3D Test Scratch Pad**: draw test strokes immediately to feel taper, grain, nib angle, spacing, jitter, and profile before saving!
  - **Controls**: Name, Geometry Profile (`Flat Ribbon | Textured Ribbon | 3D Round Tube | 3D Oval Tube | 3D Square Bevel | Scatter`), Grain/Tip selector (16 built-ins + upload custom PNG/WebP stamp), Material Mode (`Shaded | Shadeless | Glow | Cutout`), Size, Opacity, Taper Start/End, Nib Angle, Pressure Size & Opacity curves, Scatter Spacing / Jitter.
  - **Actions**: `Save Brush` (saves to IndexedDB & activates immediately), `Export .guratbrush`, `Import .guratbrush`, `Delete` (for custom brushes), and `Publish to Community` (wires into Phase B when signed in!).
- **`.guratbrush` File Format (JSON v1):** Strict parser/serializer (`src/storage/BrushSerializer.ts`) validating schema version, numeric bounds, safe data URLs (`SAFE_REFERENCE_IMAGE_DATA_URL`, max 256 KB), rejecting unknown/corrupted payloads safely.

---

## 5. Phase B Architecture — Cloudflare Full-Stack Auth, Database, Community & Creator Subscriptions

### 5.1 Cloudflare Infrastructure (`wrangler.jsonc`, `migrations/0001_init.sql`, `functions/api/**`)
- **D1 Database:** `gurat-db` (bound as `DB` in `wrangler.jsonc` & Cloudflare Pages production settings).
- **R2 Bucket:** `gurat-assets` (bound as `ASSETS_BUCKET` for artwork `.gurat` blobs, PNG thumbnails, and `.guratbrush` JSON/tip assets; max 15 MB per artwork, 512 KB per brush, 2 MB per thumbnail).
- **Environment Secrets (configured via `wrangler pages secret put`):**
  - `APP_ORIGIN` (e.g. `https://gurat.pages.dev`)
  - Optional OAuth: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`
  - Optional Payments: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `MIDTRANS_SERVER_KEY`, `MIDTRANS_CLIENT_KEY`, `MIDTRANS_IS_PRODUCTION`
  - `ENABLE_SANDBOX_PAYMENTS` (`"true"` by default until live keys are enabled, clearly labeled in UI as Sandbox/Test Mode — never disguised as real billing!).

### 5.2 Database Schema (D1 SQLite — `migrations/0001_init.sql`)
1. `users`: `id`, `username` (unique, lowercase slug), `display_name`, `email` (unique), `email_verified` (`0|1`, `1` for verified Google/GitHub OAuth, `0` for password signup without SMTP), `password_hash` (nullable for OAuth-only users), `password_salt`, `avatar_url`, `bio`, `role` (`'user' | 'admin'`, default `'user'`), `created_at`, `updated_at`.
2. `oauth_accounts`: `id`, `user_id` FK, `provider` (`'google' | 'github'`), `provider_user_id`, `created_at`, unique `(provider, provider_user_id)`.
3. `sessions`: `token_hash` PK (SHA-256 hex of opaque 32-byte cookie token), `user_id` FK, `expires_at`, `created_at`, `ip_hash`, `user_agent`.
4. `rate_limits`: `key` PK (`action:ip_hash`), `count`, `window_start`, `expires_at`.
5. `creator_tiers`: `id`, `creator_id` FK (unique 1 active tier per creator in v1), `title`, `description`, `price_idr` (integer >= 0; `0` = IDR disabled), `price_usd_cents` (integer >= 0; `0` = USD disabled), `is_active` (`0|1`), `updated_at`.
6. `follows`: `follower_id` FK, `creator_id` FK, `created_at`, PK `(follower_id, creator_id)`.
7. `memberships`: `id`, `subscriber_id` FK, `creator_id` FK, `tier_id` FK, `status` (`'active' | 'cancelled' | 'expired' | 'pending'`), `provider` (`'sandbox' | 'stripe' | 'midtrans'`), `provider_subscription_id`, `current_period_end`, `created_at`, `updated_at`, unique `(subscriber_id, creator_id)`.
8. `payment_transactions`: `id`, `user_id` FK, `creator_id` FK, `tier_id` FK, `provider` (`'sandbox' | 'stripe' | 'midtrans'`), `provider_order_id` (unique), `amount`, `platform_fee_amount`, `creator_net_amount`, `currency` (`'IDR' | 'USD'`), `status` (`'pending' | 'paid' | 'failed' | 'refunded'`), `created_at`, `updated_at`.
9. `community_artworks`: `id`, `author_id` FK, `title`, `description`, `tags_json`, `access_level` (`'free' | 'subscribers'`), `preview_r2_key` (public teaser: crisp for free, low-res server-gated blurred preview for subscribers-only), `thumbnail_r2_key` (full-res PNG, gated server-side for subscribers-only), `project_r2_key`, `stroke_count`, `downloads_count`, `likes_count`, `created_at`, `updated_at`.
10. `community_brushes`: `id`, `author_id` FK, `name`, `category`, `description`, `access_level` (`'free' | 'subscribers'`), `preview_r2_key`, `thumbnail_r2_key`, `brush_json`, `downloads_count`, `likes_count`, `created_at`, `updated_at`.
11. `community_likes`: `user_id` FK, `target_type` (`'artwork' | 'brush'`), `target_id`, `created_at`, PK `(user_id, target_type, target_id)`.

### 5.3 Hardened Authentication & Security Model (`functions/api/**`)
- **Password Hashing:** `crypto.subtle.deriveBits` (`PBKDF2`, `SHA-256`, `100_000` iterations, 16-byte random salt, 32-byte derived key, constant-time byte comparison). Enforces password length `8..128`.
- **Sessions:** 32-byte `crypto.getRandomValues` token encoded base64url, stored ONLY as `SHA-256` digest in D1 `sessions` table, delivered via `Set-Cookie: gurat_session=<token>; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`. Logout deletes DB row and expires cookie.
- **OAuth 2.0 (Google & GitHub):**
  - `GET /api/auth/providers` returns `{ email: true, google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET), github: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET), payments: { stripe: ..., midtrans: ..., sandbox: ... } }`.
  - `GET /api/auth/google/start` & `/api/auth/github/start`: generates random `state` + PKCE `code_verifier` (`S256`), stores in short-lived `HttpOnly; SameSite=Lax` signed/HMAC cookie (`10 min`), redirects to official Google/GitHub authorization URL.
  - `GET /api/auth/google/callback` & `/api/auth/github/callback`: verifies `state` cookie strictly (prevents login CSRF), exchanges code with `code_verifier`, verifies email (`email_verified === true` on Google; primary verified email on GitHub), checks `oauth_accounts` first; if an existing `users.email` row exists with `email_verified === 0` (unverified password signup), **REFUSES auto-linking** to prevent pre-account-takeover and redirects with an explicit message instructing the user to sign in with password first (or link OAuth from Account Settings!). Links cleanly only when already linked via `oauth_accounts` or when `email_verified === 1`.
- **CSRF & Header Security:**
  - All `POST/PUT/PATCH/DELETE` routes (except external payment webhooks which verify cryptographic provider signatures!) validate `Origin` / `Referer` against `APP_ORIGIN` (or `request.url` origin) and reject cross-site forged mutations with `403`.
  - `_headers` enforces `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and strict CSP.
- **Rate Limiting:** D1 sliding-window limiter on `/api/auth/register`, `/api/auth/login`, `/api/community/*/publish`, `/api/payments/checkout` (returns `429 Too Many Requests` with `Retry-After`).
- **Per-User Quotas & Cleanup:** Max 50 published artworks (<= 10 MB each) and max 50 published brushes (<= 512 KB each) per user; deleting a published item or replacing thumbnails cleanly deletes orphaned R2 objects.
- **Server-Side Thumbnail & Asset Gating:**
  - Public listing endpoints return `previewUrl` (which points to the low-res blurred teaser for locked `subscribers` items, or full thumbnail for free/entitled items) and NEVER expose `project_r2_key`, full `thumbnail_r2_key`, or full `brush_json` to unentitled callers!
  - Full thumbnail (`GET /api/community/artworks/:id/thumbnail`) and download endpoints (`GET /api/community/artworks/:id/download`, `GET /api/community/brushes/:id/download`) re-verify membership server-side and return `403 Forbidden` for unentitled callers.
- **Payment Webhooks & 30-Day Creator Pass (Stripe & Midtrans):**
  - **Billing Model (Approved):** **30-Day Creator Pass** — Midtrans Snap (QRIS, GoPay, VA, E-Wallet, Cards) bills in **IDR** (`price_idr > 0`) and Stripe Checkout bills in **USD** (`price_usd_cents > 0`). Creators may enable IDR only, USD only, or both (`0` = currency disabled). Cancelling preserves access until `current_period_end`; refunds/chargebacks revoke access immediately.
  - **Sandbox Cutover Policy (Approved 2A):** When `ENABLE_SANDBOX_PAYMENTS === "true"` (and live keys are not yet enforced), signed-in users can activate an explicitly labeled **Sandbox Test Pass** (`provider = 'sandbox'`) so the full subscribe -> unlock flow is testable live on `gurat.pages.dev`. Entitlement checks enforce `(provider !== 'sandbox' || env.ENABLE_SANDBOX_PAYMENTS === 'true')`, so flipping `ENABLE_SANDBOX_PAYMENTS` to `"false"` upon enabling live Stripe/Midtrans keys immediately revokes sandbox-only memberships!
  - `POST /api/payments/checkout`: creates a `pending` `payment_transactions` row (recording `amount`, `platform_fee_amount`, `creator_net_amount`) and returns a Stripe Checkout URL, Midtrans Snap redirect URL/token, or completes a Sandbox Test Pass when `provider === 'sandbox'` and sandbox mode is enabled.
  - `POST /api/payments/webhooks/stripe`: verifies `Stripe-Signature` (`t=...,v1=...`) via WebCrypto `HMAC-SHA256` with `STRIPE_WEBHOOK_SECRET` and 5-minute timestamp tolerance before activating/extending 30-day membership (or revoking on refund/dispute).
  - `POST /api/payments/webhooks/midtrans`: verifies `signature_key === SHA512(order_id + status_code + gross_amount + MIDTRANS_SERVER_KEY)` before activating/extending 30-day membership on `settlement`/`capture` (or revoking on `refund`/`chargeback`).

### 5.4 Community Hub & Auth UI
- **Navigation Integration (fits Ergonomic L-Dock cleanly):**
  - Inside `TopBar` (`☰ App Menu` + compact `Community` pill/icon in TopBar right cluster + Account avatar/Sign In button): opens the full-screen overlay/drawer **Community Hub** without losing the active 3D canvas session!
- **Community Hub Views (`src/ui/components/CommunityHubModal.tsx`):**
  - **Discover Artworks** & **Brushes & Tools** tabs (search, category filter, `All | Free | Subscribers Only | Following` filter).
  - **Artwork & Brush Cards:** Clean studio cards showing thumbnail, title, author handle, Free vs Subscriber badge (blurred lock overlay for locked subscriber items — zero fake metrics!), Like button, Download count, **Download / Open in Studio** (for artworks) or **1-Click Install to Brush Library** (for brushes!).
  - **Creator Profile View:** Bio, Follow / Following button (free), **Subscribe / Member** card showing creator's monthly tier price & benefits, and creator's Artworks & Brushes.
  - **Publish Modal (`PublishCommunityModal.tsx`):** Publish current 3D sketch (captures thumbnail + `.gurat` payload, title, description, `Free` vs `Subscribers Only`) OR publish any Custom Brush from the studio!
  - **Creator Dashboard Tab (when signed in):** Set up/update your Creator Membership Tier (title, description, monthly IDR & USD price, active toggle), manage your published artworks/brushes (switch Free <-> Subscribers Only or delete), view subscriber count.
  - **Auth Modal (`AuthModal.tsx`):** Clean Email + Password Sign In / Register form + **Continue with Google** & **Continue with GitHub** buttons (dynamically enabled when OAuth secrets are configured on Cloudflare, or clearly indicating *"Configure OAuth keys in Cloudflare Secrets"* if not yet provisioned — zero broken/dead buttons!).

---

## 6. Decisions Made by Builder (for user review)
1. **Local-First Preserved:** Anonymous offline sketching remains default; Auth is strictly opt-in for Community actions (publish, follow, subscribe, like).
2. **One Active Membership Tier per Creator in v1:** Keeps creator setup and subscriber gating crystal clear; multi-tier Bronze/Silver/Gold can extend `creator_tiers` cleanly later without breaking schema.
3. **Graceful Sandbox Payment Mode:** Until you add live Stripe/Midtrans API keys to Cloudflare Pages Secrets, subscriptions run in an explicit, honestly labeled **Sandbox Mode** while keeping the real Stripe & Midtrans checkout + verified webhook endpoints wired and unit-tested.
4. **Sequential Delivery:** Build & verify **Phase A** first, then **Phase B**, running automated tests + security review + live browser QA before merging, pushing, and deploying to `gurat.pages.dev`.
