# Gurat AI Studio & Global MCP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable both a 100% free built-in Gurat AI assistant (with OpenRouter OAuth PKCE, BYOK, local Ollama/LM Studio, and an offline procedural helper) and a global MCP server (OAuth 2.1 + API Key + multi-agent CLI installer) to create and edit native 3D and 2D Gurat artwork live in open browser tabs or headlessly on Cloud Projects.

**Architecture:** One pure TypeScript Studio Command Kernel (`src/engine/ai/`) defines 28 composable native Gurat tools plus `run_studio_batch` shared by a `LiveEngineExecutor` (browser `GuratEngine` with single-step composite Undo and WebGL viewport capture) and a zero-DOM/zero-Three.js `HeadlessProjectExecutor` (server Cloud Fallback and offline CLI). Cloudflare Pages Functions host `/api/ai/*`, OAuth 2.1 discovery/consent/token endpoints, Personal API Keys, and `/api/mcp` Streamable HTTP, routing live tool calls via signed HMAC RPC to a lazy `GuratAgentBridge` Durable Object inside `workers/collab` and falling back automatically to D1+R2 Cloud Projects when no tab is connected.

**Tech Stack:** React 19, TypeScript 7, Tailwind CSS v4 (`--studio-*` tokens), Zustand 5, Three.js, Cloudflare Pages Functions + D1 + R2 + Workers AI, Cloudflare Workers Durable Objects (`workers/collab`), Node.js ESM CLI (`packages/gurat-mcp`), Vitest 5.

**Spec:** [2027-01-02-gurat-ai-and-global-mcp-design.md](../specs/2027-01-02-gurat-ai-and-global-mcp-design.md)

## Global Constraints

- **Cloudflare Free ($0) safeguards:** Bind Workers AI (`"ai": { "binding": "AI" }`) for `gurat-free` with both per-user/IP rate limits and a global daily D1 circuit breaker returning `FREE_QUOTA_EXCEEDED`; enforce `MAX_HEADLESS_MCP_PROJECT_BYTES = 4 * 1024 * 1024` (4 MB, env-configurable) before parsing JSON in Cloud Fallback (`PROJECT_TOO_LARGE_FOR_HEADLESS`); connect `GuratAgentBridge` WebSocket lazily only when the logged-in user has active MCP grants/API keys or manually enables Live AI Bridge.
- **Zero-dependency backend & pure headless core:** `functions/` and `workers/collab/` add zero external npm runtime dependencies; `src/engine/ai/HeadlessProjectExecutor.ts` and everything imported by `functions/` contain zero DOM and zero `three` runtime imports; `npm run build` (`tsc --noEmit && vite build`) and `npm test` must stay green.
- **Security & privacy:** Cookie-auth mutating endpoints enforce `validateCsrfOrigin`; OAuth tokens and Personal API keys (`grt_pat_...`) are stored strictly as SHA-256 hashes in D1; `public/_headers` `connect-src` stays strict with no `https:` wildcard (explicit curated AI vendor hosts + `http://localhost:11434`, `http://127.0.0.1:11434`, `http://localhost:1234`, `http://127.0.0.1:1234`); `/api/ai/proxy` is stateless, HTTPS-only, SSRF-hardened matching `functions/api/brushes/fetch-url.ts` (blocks private/loopback/IP-literal/metadata hosts and redirects), and never persists or logs user keys.
- **Command Kernel caps:** Max 50 strokes per `draw_strokes`, max 512 points per stroke, max 20 steps per `run_studio_batch`, finite numeric checks, `#RRGGBB` hex validation, final project payload <= `MAX_CLOUD_PROJECT_BYTES` (15 MB).
- **MCP CLI distribution:** Settings UI prioritizes Remote MCP URL (`<origin>/api/mcp`) and native agent commands without requiring npm publish; `packages/gurat-mcp` (`@gurat/mcp-cli`) builds to a standalone bundled ESM CLI (`dist/cli.mjs`) with zero relative `../../src` runtime imports, distributed via repo/GitHub first, never writing unpublished public `npx gurat-mcp` commands into user configs.
- **UI, Multi-language & Antislop (Mode DURING):** All new Studio UI and `/oauth/consent` use `src/i18n/` (`en` default matching Studio + `id`), 100% `--studio-*` semantic tokens across light and dark modes per `DESIGN.md`, dials `ENERGY 1 / RHYTHM 2 / MOTION 1`, `44px` mobile / `40px` desktop targets, zero em dashes (`—`, R-02), zero AI buzzwords (R-16), zero generic Sparkle/Robot decoration icons (R-04), zero fake Pro/pay buttons (R-38), full Empty/Loading/Error states (R-27), keyboard accessibility + `Escape` close (R-32), and a verified Antislop Delivery Gate PASS report before completion.

## Review Focus

1. **Hallucinated or malformed LLM tool arguments (`NaN`, `Infinity`, >50 strokes, >512 points, unknown IDs, bad hex colors):** Validators reject before any mutation and `run_studio_batch` rolls back atomically so Undo history and scene state remain clean (pinned in Task 1, Task 2, Task 3).
2. **Cloudflare Free CPU & `$0` budget exhaustion:** Cloud Fallback checks D1 `byte_size > MAX_HEADLESS_MCP_PROJECT_BYTES` before reading/parsing R2 JSON (`PROJECT_TOO_LARGE_FOR_HEADLESS`), and `gurat-free` trips the D1 global daily circuit breaker cleanly (`FREE_QUOTA_EXCEEDED` with `resetAt`) without affecting non-AI routes (pinned in Task 4, Task 9).
3. **SSRF, key leaks, and OAuth 2.1 replay/redirect attacks:** `/api/ai/proxy` rejects IP literals, `.local`/`.internal`, HTTP, redirects, and strips keys from all error strings; `/api/oauth/token` rejects replayed auth codes, invalid PKCE `S256` verifiers, mismatched `redirect_uri`, and revokes the entire token family on refresh token reuse (pinned in Task 4, Task 8).
4. **Live Bridge mid-RPC tab disconnect & read-only Collab viewer mutation:** Disconnecting a live tab during an active `rpc:request` rejects immediately with `LIVE_TAB_DISCONNECTED` (no hung 25s wait), and `LiveEngineExecutor` refuses mutations when `readOnlyViewerMode` is active (pinned in Task 3, Task 7).
5. **Non-destructive global config merging in `packages/gurat-mcp`:** Installing or uninstalling preserves all unrelated MCP servers and comments/keys across Claude Code JSON, Codex TOML, Antigravity JSON, OpenCode JSON, and Droid CLI JSON, writes a `.bak` backup, and aborts without truncating on malformed existing files (pinned in Task 11).

---

## File Structure Map

- **Pure Studio Command Kernel (`src/engine/ai/` & `src/engine/pixel/PlanePaintRecord.ts`):**
  - `src/engine/pixel/PlanePaintRecord.ts`: Pure zero-Three.js `PlaneRecord` type, `validPlanePaint`, and sparse 32x32 tile encoder/decoder helpers (re-exported by `src/engine/pixel/PlanePaint.ts`).
  - `src/engine/ai/types.ts`: Tool names (`GuratAiToolName`), execution mode, tool result contracts, `GuratCommandExecutor`, and batch/error code types.
  - `src/engine/ai/toolCatalog.ts`: Single source of truth for all 28 tool schemas (full + compact modes for token efficiency), capability handbook, and brush lookup helpers.
  - `src/engine/ai/validators.ts`: Strict payload bounds, coordinate finiteness, color hex validation, and normalized schema parsers.
  - `src/engine/ai/geometryHelpers.ts`: Pure Catmull-Rom/Bezier curve sampler with pressure taper, 3D/2D shape generators (`line`, `rectangle`, `circle`, `ellipse`, `arc`, `polygon`, `star`, `helix`, `spiral`), plane projection, and mirror/radial stroke expansion.
  - `src/engine/ai/HeadlessProjectExecutor.ts`: Pure zero-DOM/zero-Three.js executor mutating `GuratProject` v5 with atomic batch rollback.
  - `src/engine/ai/LiveEngineExecutor.ts`: Browser executor running against `GuratEngine` with single-step composite `CommandHistory` Undo, WebGL `capture_viewport`, and read-only viewer guard.
- **Built-in Free AI Backend & Proxy (`functions/api/ai/` & `functions/api/_lib/aiGuard.ts`):**
  - `functions/api/_lib/aiGuard.ts`: Global daily D1 budget circuit breaker, per-user/IP quota checks, and SSRF-safe HTTPS URL validator for `/api/ai/proxy`.
  - `functions/api/ai/status.ts`: Real quota & provider availability status endpoint.
  - `functions/api/ai/chat.ts`: Cloudflare Workers AI free-tier streaming chat + tool-calling endpoint with optional free env fallback.
  - `functions/api/ai/proxy.ts`: Stateless CORS relay for Anthropic and custom public HTTPS OpenAI-compatible BYOK endpoints.
- **i18n, Client AI Orchestrator & Studio UI (`src/i18n/`, `src/services/`, `src/ui/`):**
  - `src/i18n/index.ts`, `src/i18n/en.ts`, `src/i18n/id.ts`: Lightweight typed translation registry and hook (`useI18n`).
  - `src/services/openRouterOAuth.ts`: Browser OpenRouter OAuth PKCE start/exchange helpers.
  - `src/services/offlineArtHelper.ts`: Zero-network deterministic 3D/2D scene/lighting/layout recipes.
  - `src/services/guratAi.ts`: Modular `AiProviderAdapter` registry (`gurat-free`, `openrouter-oauth`, `byok`, `local-ollama`, `offline-helper`, plus `billingMode` extension point) and stoppable 10-turn agentic loop.
  - `src/services/mcpBridgeClient.ts`: Lazy browser WebSocket client for `GuratAgentBridge` DO with live activity notifications and single-click Undo/Pause.
  - `src/ui/components/AiStudioDrawer.tsx`, `src/ui/components/OAuthConsentView.tsx`, updates to `TopBar.tsx`, `SettingsModal.tsx`, `useGuratStore.ts`, and `App.tsx`.
- **Live Bridge DO, OAuth 2.1, API Keys & Remote MCP (`workers/collab/`, `migrations/`, `functions/`):**
  - `migrations/0005_ai_mcp_oauth.sql`: `mcp_oauth_clients`, `mcp_oauth_codes`, `mcp_oauth_tokens`, `mcp_api_keys`.
  - `workers/collab/src/index.ts` & `workers/collab/wrangler.jsonc`: `GuratAgentBridge` SQLite Durable Object (`v2` migration) with `/agent-bridge/ws` and HMAC `/agent-bridge/dispatch`.
  - `functions/api/_lib/mcpAuth.ts`, `functions/.well-known/*`, `functions/api/oauth/*`, `functions/api/mcp/*`: Full OAuth 2.1 PKCE server, Personal API Keys, Live Bridge token/status, and Streamable HTTP `/api/mcp` with automatic Live -> Cloud routing.
- **Global Multi-Agent CLI (`packages/gurat-mcp/`):**
  - `packages/gurat-mcp/src/auth.ts`, `remoteClient.ts`, `stdioBridge.ts`, `agentTargets.ts`, `configMergers.ts`, `cli.ts`, build script producing standalone `packages/gurat-mcp/dist/cli.mjs`.

---

### Task 1: Studio Tool Catalog, Validators & Pure Geometry Helpers

**Files:**
- Create: `src/engine/pixel/PlanePaintRecord.ts`
- Modify: `src/engine/pixel/PlanePaint.ts:1-30`
- Create: `src/engine/ai/types.ts`
- Create: `src/engine/ai/toolCatalog.ts`
- Create: `src/engine/ai/validators.ts`
- Create: `src/engine/ai/geometryHelpers.ts`
- Test: `tests/engine/ai/tool-catalog-and-validators.test.ts`

**Interfaces:**
- Consumes: `src/engine/core/types.ts` (`GuratProject`, `StrokeData`, `FillPolygonData`, `Vec3`, `BRUSH_PACK_IDS`), `src/engine/brushes/BrushPresets.ts` (`LEGACY_BRUSH_PRESETS`, `BRUSH_PACKS`).
- Produces:
  - `src/engine/pixel/PlanePaintRecord.ts`: `PlaneRecord`, `PLANE_PAINT_SIZE`, `PLANE_TILE_SIZE`, `validPlanePaint(value: unknown): value is PlaneRecord`, `paintDabsOnPlaneRecord(record: PlaneRecord | undefined, dabs: HeadlessPixelDab[]): PlaneRecord`.
  - `src/engine/ai/types.ts`: `GuratAiToolName` (union of all 28 tool names), `ToolExecutionMode = 'live' | 'cloud' | 'local-file'`, `ToolErrorCode`, `ToolCallResult`, `GuratCommandExecutor`.
  - `src/engine/ai/toolCatalog.ts`: `GURAT_AI_TOOLS: readonly GuratAiToolSpec[]`, `getToolDefinitions(mode: 'full' | 'compact'): ToolJsonSchema[]`, `GURAT_DRAWING_HANDBOOK: string`.
  - `src/engine/ai/validators.ts`: `AI_LIMITS` (`MAX_STROKES_PER_CALL = 50`, `MAX_POINTS_PER_STROKE = 512`, `MAX_BATCH_STEPS = 20`, `MAX_OBJECT_IDS = 25`), `validateToolArgs(tool: GuratAiToolName, raw: unknown): ValidationResult`.
  - `src/engine/ai/geometryHelpers.ts`: `sampleSmoothPolyline(points: Vec3[], samplesPerSeg: number, closed?: boolean): Vec3[]`, `generateShapePolyline(spec: ShapeSpec): Vec3[]`, `project2DToPlane(u: number, v: number, plane: CanvasPlaneData): { position: Vec3; normal: Vec3 }`.

- [ ] **Step 1: Write the failing test**

Create `tests/engine/ai/tool-catalog-and-validators.test.ts` testing:
1. `GURAT_AI_TOOLS` contains all 28 unique tool names matching `GuratAiToolName` and `getToolDefinitions('compact')` is strictly smaller in serialized JSON bytes than `getToolDefinitions('full')`.
2. `validateToolArgs('draw_strokes', ...)` rejects `NaN`/`Infinity` coordinates, rejects 51 strokes (`> 50`), rejects a stroke with 513 points (`> 512`), rejects invalid hex color `'not-a-color'`, and accepts valid 3D + 2D plane strokes.
3. `validateToolArgs('run_studio_batch', ...)` rejects 21 steps (`> 20`) and rejects nested `run_studio_batch`.
4. `generateShapePolyline` produces closed rings for `circle`, `rectangle`, `polygon`, `star`, and helical 3D points for `helix` with finite coordinates.
5. `paintDabsOnPlaneRecord` produces a `PlaneRecord` that passes `validPlanePaint` with zero `three` imports.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/engine/ai/tool-catalog-and-validators.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Extract `src/engine/pixel/PlanePaintRecord.ts` and re-export in `src/engine/pixel/PlanePaint.ts`**

Move `PlaneRecord` and `validPlanePaint` into `src/engine/pixel/PlanePaintRecord.ts` (zero `three` imports), add `paintDabsOnPlaneRecord(record, dabs)` using pure `Uint8Array` + base64 tile encoding matching `PlanePaint`'s 1024x1024 / 32x32 sparse tile layout, and re-export `PlaneRecord` and `validPlanePaint` from `src/engine/pixel/PlanePaint.ts`.

- [ ] **Step 4: Implement `types.ts`, `toolCatalog.ts`, `validators.ts`, and `geometryHelpers.ts` in `src/engine/ai/`**

Implement all 28 tool definitions from Spec Section 5.1, strict validators enforcing `AI_LIMITS`, Catmull-Rom smooth polyline sampling with pressure taper profiles, 3D/2D shape builders, and plane basis projection matching `CanvasPlaneData` rotation/position/scale. Ensure zero DOM and zero `three` imports across all files in this task.

- [ ] **Step 5: Run tests and verify build**

Run: `npm test -- tests/engine/ai/tool-catalog-and-validators.test.ts tests/studio/plane-paint.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/engine/pixel/PlanePaintRecord.ts src/engine/pixel/PlanePaint.ts src/engine/ai/types.ts src/engine/ai/toolCatalog.ts src/engine/ai/validators.ts src/engine/ai/geometryHelpers.ts tests/engine/ai/tool-catalog-and-validators.test.ts
git commit -m "feat(ai): add unified 28-tool studio catalog, validators, and pure geometry helpers"
```

---

### Task 2: Headless Project Executor (`GuratProject` v5 Pure Mutator)

**Files:**
- Create: `src/engine/ai/projectValidation.ts`
- Create: `src/engine/ai/HeadlessProjectExecutor.ts`
- Test: `tests/engine/ai/headless-executor.test.ts`

**Interfaces:**
- Consumes: Task 1 exports (`src/engine/ai/types.ts`, `toolCatalog.ts`, `validators.ts`, `geometryHelpers.ts`, `PlanePaintRecord.ts`), `src/engine/core/types.ts`, `src/engine/core/StarterTemplates.ts` (check zero-DOM/zero-Three.js or pure template helper), `src/engine/brushes/BrushPresets.ts`, `src/engine/stage/StageManager.ts` (if pure; otherwise pure constants).
- Produces:
  - `src/engine/ai/projectValidation.ts`: `parseHeadlessProjectJson(rawJson: string): { ok: true; project: GuratProject } | { ok: false; error: string }`, `serializeHeadlessProject(project: GuratProject): string` (zero Three.js / zero DOM imports!).
  - `src/engine/ai/HeadlessProjectExecutor.ts`: `createHeadlessExecutor(initial: GuratProject, opts?: { projectCallbacks?: HeadlessProjectCallbacks }): HeadlessProjectExecutor`, `executeHeadlessTool(project: GuratProject, tool: GuratAiToolName, args: unknown, opts?: HeadlessExecOptions): Promise<{ project: GuratProject; result: ToolCallResult; changed: boolean }>`.

- [ ] **Step 1: Write the failing test**

Create `tests/engine/ai/headless-executor.test.ts` asserting:
1. `draw_strokes` adds native `StrokeData` (with smooth curve sampling, mirror expansion, brush/material overrides, and 2D canvas plane projection) and `inspect_scene` reflects exact counts and bounding box.
2. `draw_shapes`, `draw_vector_paths`, `create_fill_regions`, `paint_pixel_layer`, `create_custom_brush`, `manage_canvases_and_layers`, `manage_3d_guides`, `manage_volumes_and_assets`, `manage_measurements_and_guides_2d`, `transform_objects`, `apply_group_modifiers`, `set_camera`, `manage_bookmarks`, `set_environment_and_lights`, `manage_animation`, `manage_storyboard_and_audio`, `manage_comic`, and `export_artwork` (`.gurat` & pure SVG) each mutate/read `GuratProject` validly.
3. `capture_viewport` and `export_artwork({ format: 'glb' })` return `{ ok: false, errorCode: 'REQUIRES_LIVE_BROWSER' }` without mutating project state.
4. `run_studio_batch` rolls back ALL preceding mutations when step N fails validation (Review Focus #1: atomic rollback leaves `project` deep-equal to before).
5. Output of `serializeHeadlessProject` passes `deserializeGuratProject` from `src/storage/GuratSerializer.ts` and stays under `MAX_CLOUD_PROJECT_BYTES`.
6. Importing `HeadlessProjectExecutor.ts` pulls zero `three` or `window`/`document` dependencies.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/engine/ai/headless-executor.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `projectValidation.ts` and `HeadlessProjectExecutor.ts`**

Implement pure `GuratProject` v5 validation/cloning/serialization and full execution handlers for all 28 tools on `GuratProject` (working on a deep clone so failed batch steps discard cleanly without partial mutation). Implement pure SVG export for strokes/fills when `export_artwork({ format: 'svg' })` runs headlessly. Enforce `MAX_CLOUD_PROJECT_BYTES = 15 * 1024 * 1024` after serialization.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/engine/ai/headless-executor.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/engine/ai/projectValidation.ts src/engine/ai/HeadlessProjectExecutor.ts tests/engine/ai/headless-executor.test.ts
git commit -m "feat(ai): implement pure headless GuratProject v5 tool executor with atomic batching"
```

---

### Task 3: Live Engine Executor & Composite Undo Integration

**Files:**
- Modify: `src/engine/core/GuratEngine.ts` (add minimal public programmatic transaction/mutation helpers: `runCompositeCommand(label: string, fn: () => void): boolean`, `commitProgrammaticStrokes`, `commitProgrammaticFills`, `getSceneSummaryData`, `captureViewportForAi`, `isReadOnlyViewerMode`)
- Create: `src/engine/ai/LiveEngineExecutor.ts`
- Test: `tests/engine/ai/live-executor.test.ts`

**Interfaces:**
- Consumes: Task 1 exports, `GuratEngine` (`src/engine/core/GuratEngine.ts`), `CommandHistory` (`src/engine/core/CommandHistory.ts`), `brushRegistry`.
- Produces:
  - `src/engine/ai/LiveEngineExecutor.ts`: `LiveEngineExecutor` class implementing `GuratCommandExecutor` (`execute(tool: GuratAiToolName, rawArgs: unknown): Promise<ToolCallResult>`), with optional `projectActions` bridge (`listProjects`, `createProject`, `openProject`, `saveProject`, `renameProject`) supplied by `App.tsx`.

- [ ] **Step 1: Write the failing test**

Create `tests/engine/ai/live-executor.test.ts` (using mock/real `GuratEngine` pattern from `tests/engine/core/core.test.ts`) asserting:
1. `run_studio_batch` combining `manage_canvases_and_layers` + `draw_strokes` + `create_fill_regions` + `set_environment_and_lights` creates all native objects on `GuratEngine` and pushes **exactly 1** composite Undo entry (`engine.undo()` reverts the entire AI turn cleanly, `engine.redo()` restores it).
2. `capture_viewport` with an optional camera override calls `exportImage` (maxWidth <= 1024) and restores the user's prior `CameraState` even if capture throws.
3. Review Focus #4: when `engine.setReadOnlyViewerMode(true)` is active, mutating tools (`draw_strokes`, `transform_objects`, `run_studio_batch`) return `{ ok: false, errorCode: 'READ_ONLY_VIEWER' }` while read tools (`inspect_scene`, `list_brushes`, `capture_viewport`) still succeed.
4. Review Focus #1: malformed `draw_strokes` inside `run_studio_batch` rolls back prior steps in the batch and leaves `CommandHistory` count unchanged.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/engine/ai/live-executor.test.ts`
Expected: FAIL.

- [ ] **Step 3: Add minimal programmatic transaction helpers to `src/engine/core/GuratEngine.ts` and implement `src/engine/ai/LiveEngineExecutor.ts`**

Add a lightweight composite snapshot/command wrapper on `GuratEngine` (leveraging `serializeProject()` / hydration or fine-grained stroke/fill/stage commands so 1 AI turn = 1 `CommandHistory` entry, emitting `mutated` and `collabStudioOp` when live). Implement all 28 tools in `LiveEngineExecutor` delegating to real `GuratEngine` APIs (`switchStudio`, `setBrush`, `setMaterialConfig`, `addPrimitiveGuide`, `createLoftFromSelectedStrokes`, `revolveSelectedStroke`, `bendGuide`, `addSceneLight`, `captureBookmark`, `setAnimationEnabled`, `setComicDocument`, `exportImage`, `exportGLB`, `exportOBJ`, `exportProjectToSvg`, `exportProjectToOra`).

- [ ] **Step 4: Run tests to verify pass and no engine regressions**

Run: `npm test -- tests/engine/ai/live-executor.test.ts tests/engine/core/core.test.ts tests/engine/core/history-and-stage.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/engine/core/GuratEngine.ts src/engine/ai/LiveEngineExecutor.ts tests/engine/ai/live-executor.test.ts
git commit -m "feat(ai): implement LiveEngineExecutor with composite undo and viewport capture"
```

---

### Task 4: Free Gurat AI Backend (`/api/ai/chat`, `/api/ai/status`, `/api/ai/proxy`) & CSP Hardening

**Files:**
- Modify: `wrangler.jsonc` (add `"ai": { "binding": "AI" }` and Free-tier default vars `GURAT_FREE_AI_MODEL`, `GURAT_FREE_DAILY_GLOBAL_LIMIT`, `GURAT_FREE_USER_DAILY_LIMIT`, `GURAT_FREE_GUEST_DAILY_LIMIT`, `MAX_HEADLESS_MCP_PROJECT_BYTES`)
- Modify: `public/_headers` (extend `connect-src` ONLY with curated AI vendor hosts + loopback Ollama `11434` / LM Studio `1234`, zero `https:` wildcard)
- Modify: `functions/api/_lib/types.ts` (add `WorkersAiBinding`, `AI?: WorkersAiBinding`, and AI/MCP env vars to `PagesEnv`)
- Create: `functions/api/_lib/aiGuard.ts`
- Create: `functions/api/ai/status.ts`
- Create: `functions/api/ai/chat.ts`
- Create: `functions/api/ai/proxy.ts`
- Modify: `tests/backend/_helpers/mockEnv.ts` (add `MockWorkersAi` binding support)
- Test: `tests/backend/ai-chat-and-proxy.test.ts`

**Interfaces:**
- Consumes: `functions/api/_lib/auth.ts` (`getSessionUser`), `functions/api/_lib/security.ts` (`checkRateLimit`, `validateCsrfOrigin`, `getClientIpHash`, `jsonResponse`, `errorResponse`), SSRF checks matching `functions/api/brushes/fetch-url.ts`.
- Produces:
  - `GET /api/ai/status` -> `{ freeTierAvailable, model, remainingToday, dailyLimit, resetAt, globalRemainingToday, fallbackConfigured }`.
  - `POST /api/ai/chat` -> accepts `{ messages, tools, includeVision?, maxTokens? }`, enforces CSRF + D1 per-user/guest rate limit + **D1 global daily circuit breaker** (`FREE_QUOTA_EXCEEDED` with `resetAt` on 429), invokes `env.AI.run(...)` (or optional `GURAT_FREE_AI_FALLBACK_*`), returns normalized JSON or SSE stream `{ textDelta, toolCalls, usage, done }`.
  - `POST /api/ai/proxy` -> accepts `{ provider, targetUrl?, apiKey, payload }`, enforces CSRF + strict SSRF validator, proxies to Anthropic or validated public HTTPS OpenAI-compatible URL with `redirect: 'error'`, never logs or echoes `apiKey`.

- [ ] **Step 1: Write the failing test**

Create `tests/backend/ai-chat-and-proxy.test.ts` asserting:
1. `GET /api/ai/status` reports accurate remaining quota and `freeTierAvailable: true` when `AI` binding is present.
2. `POST /api/ai/chat` calls `env.AI.run`, returns assistant text + parsed tool calls, and increments both user/IP and global daily D1 counters.
3. Review Focus #2: when the global D1 daily limit is reached, `POST /api/ai/chat` returns HTTP 429 with `{ code: 'FREE_QUOTA_EXCEEDED', resetAt }` without calling `env.AI.run` (and falls back to `GURAT_FREE_AI_FALLBACK_URL` only if configured).
4. Review Focus #3: `POST /api/ai/proxy` rejects `http://`, `https://127.0.0.1/...`, `https://169.254.169.254/...`, `https://10.0.0.1/...`, `https://localhost/...`, `https://foo.internal/...`, rejects CSRF mismatch, forwards valid Anthropic / public HTTPS OpenAI-compatible requests cleanly, and error responses never contain the caller's `apiKey`.
5. `public/_headers` `connect-src` contains curated AI hosts + `http://localhost:11434` / `http://127.0.0.1:11434` / `http://localhost:1234` / `http://127.0.0.1:1234` and does NOT contain a bare `https:` wildcard.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/backend/ai-chat-and-proxy.test.ts`
Expected: FAIL.

- [ ] **Step 3: Update `wrangler.jsonc`, `public/_headers`, `functions/api/_lib/types.ts`, `tests/backend/_helpers/mockEnv.ts`, and implement `aiGuard.ts`, `status.ts`, `chat.ts`, and `proxy.ts`**

Keep zero external npm dependencies in `functions/`. In `aiGuard.ts`, key daily D1 counters by UTC date (`ai_global:YYYY-MM-DD`, `ai_user:<id>:YYYY-MM-DD`, `ai_guest:<ipHash>:YYYY-MM-DD`) so reset at 00:00 UTC aligns directly with Cloudflare Workers AI's 10,000 Neurons/day reset.

- [ ] **Step 4: Run tests and verify TypeScript build**

Run: `npm test -- tests/backend/ai-chat-and-proxy.test.ts tests/backend/brush-fetch-url.test.ts; npm run build`
Expected: PASS and clean build.

- [ ] **Step 5: Commit**

```bash
git add wrangler.jsonc public/_headers functions/api/_lib/types.ts functions/api/_lib/aiGuard.ts functions/api/ai/status.ts functions/api/ai/chat.ts functions/api/ai/proxy.ts tests/backend/_helpers/mockEnv.ts tests/backend/ai-chat-and-proxy.test.ts
git commit -m "feat(ai-backend): add Cloudflare Free Workers AI chat, daily circuit breaker, SSRF-safe BYOK proxy, and curated CSP"
```

---

### Task 5: Multi-Language Foundation (`src/i18n/`), Provider Registry & Client Agentic Loop

**Files:**
- Create: `src/i18n/index.ts`
- Create: `src/i18n/en.ts`
- Create: `src/i18n/id.ts`
- Create: `src/services/openRouterOAuth.ts`
- Create: `src/services/offlineArtHelper.ts`
- Create: `src/services/guratAi.ts`
- Modify: `src/ui/store/useGuratStore.ts` (add `locale: 'en' | 'id'` persisted in `gurat-ui-prefs-v1`, `aiDrawerOpen`, `settingsTab: ... | 'ai-mcp'`, `aiProviderConfig`, `mcpBridgeState`, `mcpActivityLog`)
- Test: `tests/engine/ai/gurat-ai-orchestrator.test.ts`

**Interfaces:**
- Consumes: Task 1 (`getToolDefinitions`, `GURAT_DRAWING_HANDBOOK`), Task 3 (`LiveEngineExecutor`), Task 4 (`/api/ai/chat`, `/api/ai/status`, `/api/ai/proxy`).
- Produces:
  - `src/i18n/index.ts`: `Locale = 'en' | 'id'`, `t(locale: Locale, key: TranslationKey, vars?: Record<string, string | number>): string`, `useI18n()`.
  - `src/services/openRouterOAuth.ts`: `startOpenRouterPkceLogin(returnUrl: string): Promise<string>`, `completeOpenRouterPkceCallback(code: string): Promise<{ apiKey: string }>`.
  - `src/services/offlineArtHelper.ts`: `OFFLINE_ART_RECIPES`, `runOfflineArtRecipe(executor: GuratCommandExecutor, recipeId: string, params?: Record<string, unknown>): Promise<ToolCallResult>`.
  - `src/services/guratAi.ts`: `AiProviderId = 'gurat-free' | 'openrouter-oauth' | 'byok' | 'local-ollama' | 'offline-helper'`, `AiProviderAdapter` (including `billingMode: 'free' | 'byok' | 'metered'` future slot), `detectOllamaModels(baseUrl: string): Promise<string[]>`, `testByokConnection(cfg: ByokConfig): Promise<{ ok: boolean; error?: string }>`, `runGuratAiTurn(opts: GuratAiTurnOptions): Promise<GuratAiTurnResult>`.

- [ ] **Step 1: Write the failing test**

Create `tests/engine/ai/gurat-ai-orchestrator.test.ts` asserting:
1. `en.ts` and `id.ts` have 100% identical key sets, zero em dashes (`—`), and zero forbidden AI buzzwords.
2. `runGuratAiTurn` executes a multi-step loop (LLM returns `draw_strokes` tool call -> `LiveEngineExecutor` executes -> result fed back -> LLM finishes), respects `AbortSignal` mid-loop, and caps at 10 steps.
3. When `includeViewportImage: true` and provider supports vision, orchestrator attaches `capture_viewport` PNG to the prompt context; when provider does not support vision, it omits image payloads cleanly.
4. `openRouterOAuth` generates valid SHA-256 PKCE verifier/challenge and exchanges code cleanly with mocked `fetch`.
5. `offlineArtHelper` builds real native 3D/2D studio structures (isometric room, layered 2D poster planes, warm sunset lighting rig) via `HeadlessProjectExecutor` / `LiveEngineExecutor` with zero network calls.
6. `useGuratStore` persists `locale` in `gurat-ui-prefs-v1` and keeps BYOK key in `sessionStorage` by default (only touching `localStorage` when user explicitly enables `rememberKeyLocally`).

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/engine/ai/gurat-ai-orchestrator.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/i18n/*`, `openRouterOAuth.ts`, `offlineArtHelper.ts`, `guratAi.ts`, and update `useGuratStore.ts`**

Implement the modular provider registry (`gurat-free`, `openrouter-oauth`, `byok` with direct browser fetch for curated CORS providers & `/api/ai/proxy` for Anthropic/custom HTTPS, `local-ollama` for Ollama/LM Studio, and `offline-helper`). Keep the `billingMode` extension point strictly internal (no placeholder paid provider rendered in UI).

- [ ] **Step 4: Run tests to verify pass**

Run: `npm test -- tests/engine/ai/gurat-ai-orchestrator.test.ts tests/ui/ergonomic-store.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/i18n/ src/services/openRouterOAuth.ts src/services/offlineArtHelper.ts src/services/guratAi.ts src/ui/store/useGuratStore.ts tests/engine/ai/gurat-ai-orchestrator.test.ts
git commit -m "feat(ai): add en/id i18n foundation, modular AI providers, OpenRouter PKCE, Ollama, and agentic loop"
```

---

### Task 6: Studio AI Drawer, TopBar Entry & Settings `AI & MCP` Tab (Antislop DURING)

**Files:**
- Create: `src/ui/components/AiStudioDrawer.tsx`
- Create: `src/ui/components/AiMcpSettingsTab.tsx`
- Modify: `src/ui/components/TopBar.tsx` (add 40px accessible `Gurat AI` button with functional active/live-bridge indicator dot)
- Modify: `src/ui/components/SettingsModal.tsx` (add `AI & MCP` tab + UI Language selector `en`/`id` under Workspace)
- Modify: `src/App.tsx` (lazy-mount `AiStudioDrawer`, handle OpenRouter OAuth PKCE callback `?openrouter_oauth=1&code=...`, wire `LiveEngineExecutor` with project callbacks)
- Test: `tests/ui/ai-studio-and-settings.test.tsx`

**Interfaces:**
- Consumes: Task 3 (`LiveEngineExecutor`), Task 5 (`useI18n`, `guratAi.ts`, `openRouterOAuth.ts`, `offlineArtHelper.ts`, `useGuratStore`).
- Produces:
  - `AiStudioDrawer` component (floating draggable desktop drawer + responsive mobile bottom sheet, `.studio-popover`, 100% `--studio-*` tokens, `ENERGY 1 / RHYTHM 2 / MOTION 1`).
  - `AiMcpSettingsTab` component embedded in `SettingsModal` (provider config, quota indicator, OpenRouter OAuth connect, BYOK form + working Test Connection, Ollama model detector, Remote MCP URL copy, agent setup tabs for Claude Code, Codex, Antigravity, OpenCode, Droid CLI, Repo/GitHub CLI installer, Other JSON/TOML, Live Bridge toggle + activity log, API Keys & OAuth Grants UI wired to Task 7/8 endpoints with real loading/empty/error states).

- [ ] **Step 1: Write the failing test**

Create `tests/ui/ai-studio-and-settings.test.tsx` asserting:
1. TopBar `Gurat AI` button opens `AiStudioDrawer`; `Escape` closes it; respects Left-Handed Mode; button has accessible name and no dead controls.
2. `AiStudioDrawer` renders Empty state (3 clickable Gurat starter prompts), Loading/Streaming state (live tool trace + working Stop button), Completed state (step trace + working `Undo AI Step` button calling `engine.undo()`), and Error state (quota exceeded -> offers 1-click switch to OpenRouter/BYOK/Ollama/Offline Helper).
3. `SettingsModal` switches to `AI & MCP` tab, renders Remote MCP URL (`<origin>/api/mcp`) and per-agent setup tabs (Claude Code, Codex, Antigravity, OpenCode, Droid CLI, Repo CLI, Generic JSON/TOML) with working Copy buttons, and contains ZERO unpublished `npx gurat-mcp` strings and ZERO fake Pro/pay buttons.
4. Switching UI language between `en` and `id` updates `AiStudioDrawer` and `AI & MCP` labels live.
5. Static scan test verifies zero em dashes (`—`), zero hardcoded Tailwind palette colors (`slate-*`, `emerald-*`, `amber-*`, `dark:*`), and zero Sparkle/Robot icons in new AI/MCP UI components.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/ui/ai-studio-and-settings.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `AiStudioDrawer.tsx`, `AiMcpSettingsTab.tsx`, and wire into `TopBar.tsx`, `SettingsModal.tsx`, and `App.tsx`**

Follow `DESIGN.md` strictly: `.studio-popover`, `.studio-chip`, `.studio-btn`, `--studio-*` variables only, functional icons (e.g., `PenTool`/`SlidersHorizontal`/`Plug`/`Terminal`/`Layers` from existing icon set with `aria-hidden="true"`), `44px` mobile / `40px` desktop targets, visible `<label>` on every field, `:focus-visible` `2px --studio-accent` ring.

- [ ] **Step 4: Run tests and verify build**

Run: `npm test -- tests/ui/ai-studio-and-settings.test.tsx tests/ui/studio-hud.test.tsx; npm run build`
Expected: PASS and clean build.

- [ ] **Step 5: Commit**

```bash
git add src/ui/components/AiStudioDrawer.tsx src/ui/components/AiMcpSettingsTab.tsx src/ui/components/TopBar.tsx src/ui/components/SettingsModal.tsx src/App.tsx tests/ui/ai-studio-and-settings.test.tsx
git commit -m "feat(ai-ui): add Gurat AI studio drawer, i18n language switcher, and AI & MCP settings tab"
```

---

### Task 7: Live Canvas Bridge Durable Object (`GuratAgentBridge`) & Lazy Browser Client

**Files:**
- Modify: `workers/collab/wrangler.jsonc` (add `AGENT_BRIDGES` Durable Object binding + `v2` SQLite migration for `GuratAgentBridge`)
- Modify: `workers/collab/src/index.ts` (export `GuratAgentBridge` class + route `/agent-bridge/ws` and HMAC-signed `/agent-bridge/dispatch` & `/agent-bridge/status`)
- Create: `functions/api/mcp/bridge-token.ts`
- Create: `functions/api/mcp/status.ts`
- Create: `src/services/mcpBridgeClient.ts`
- Modify: `src/App.tsx` (mount lazy `McpBridgeClient`: connect only when user is logged in AND either `/api/mcp/status` shows active MCP grant/API key or user enabled manual Live Bridge toggle; show live agent activity toast with Undo/Pause)
- Test: `tests/backend/agent-bridge-do.test.ts`

**Interfaces:**
- Consumes: `workers/collab/src/index.ts` HMAC token helpers, `functions/api/_lib/auth.ts`, `functions/api/_lib/collab.ts` (`getCollabTokenSecret`, `resolveCollabWsUrl`), Task 3 (`LiveEngineExecutor`).
- Produces:
  - `GuratAgentBridge` Durable Object: routes `POST /agent-bridge/dispatch` (`{ userId, tool, args, targetProjectId?, callerName }`) to most recently focused matching connected tab via `rpc:request`, resolves on `rpc:response` (25s timeout), returns `{ connected: false }` if no tab matches, rejects immediately with `{ connected: true, ok: false, errorCode: 'LIVE_TAB_DISCONNECTED' }` if the tab socket closes mid-RPC.
  - `POST /api/mcp/bridge-token` -> `{ wsUrl, token, expiresAt }` (15-min HMAC token scoped to `userId`).
  - `GET /api/mcp/status` -> `{ hasActiveMcpCredentials, activeGrantCount, activeKeyCount, liveConnected, connectedTabs }`.
  - `src/services/mcpBridgeClient.ts`: `McpBridgeClient` class (`connect`, `disconnect`, `updateTabContext`, `onActivity`).

- [ ] **Step 1: Write the failing test**

Create `tests/backend/agent-bridge-do.test.ts` (reusing the mock Durable Object harness pattern from `tests/backend/collab-rooms-and-do.test.ts`) asserting:
1. Tab connects with valid HMAC token, registers `{ tabId, projectId, focusedAt }`, and `POST /agent-bridge/dispatch` forwards `rpc:request` and resolves with the tab's `rpc:response` (including PNG data for `capture_viewport`).
2. With 2 tabs open, dispatch without `targetProjectId` routes to the most recently focused tab; with `targetProjectId`, routes specifically to the matching tab (or returns `{ connected: false }` if that project isn't open).
3. Review Focus #4: closing the tab socket while an `rpc:request` is in-flight immediately resolves the dispatch with `{ connected: true, ok: false, errorCode: 'LIVE_TAB_DISCONNECTED' }` instead of hanging.
4. Unauthorized/invalid HMAC dispatch requests return HTTP 401.
5. Lazy browser client test: `McpBridgeClient` does NOT open a WebSocket when `hasActiveMcpCredentials === false` and manual toggle is off; connects once enabled or when active key/grant exists.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/backend/agent-bridge-do.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `GuratAgentBridge` DO, `/api/mcp/bridge-token`, `/api/mcp/status`, and `McpBridgeClient`**

Keep `workers/collab/src/index.ts` zero-external-dependency. Support Hibernation WebSockets with serialized tab attachment metadata (`{ tabId, userId, projectId, projectName, activeStudio, focusedAt }`) and clean in-memory pending RPC map cancellation on `webSocketClose`/`webSocketError`.

- [ ] **Step 4: Run tests and verify no Collab regressions**

Run: `npm test -- tests/backend/agent-bridge-do.test.ts tests/backend/collab-rooms-and-do.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add workers/collab/wrangler.jsonc workers/collab/src/index.ts functions/api/mcp/bridge-token.ts functions/api/mcp/status.ts src/services/mcpBridgeClient.ts src/App.tsx tests/backend/agent-bridge-do.test.ts
git commit -m "feat(mcp-bridge): add lazy GuratAgentBridge Durable Object and live browser RPC client"
```

---

### Task 8: D1 Schema Migration, OAuth 2.1 PKCE Server, Personal API Keys & Consent UI

**Files:**
- Create: `migrations/0005_ai_mcp_oauth.sql`
- Create: `functions/api/_lib/mcpAuth.ts`
- Create: `functions/.well-known/oauth-protected-resource.ts`
- Create: `functions/.well-known/oauth-authorization-server.ts`
- Create: `functions/api/oauth/register.ts`
- Create: `functions/api/oauth/authorize.ts`
- Create: `functions/api/oauth/token.ts`
- Create: `functions/api/oauth/revoke.ts`
- Create: `functions/api/oauth/grants.ts`
- Create: `functions/api/mcp/keys.ts`
- Create: `functions/api/mcp/keys/[id].ts`
- Create: `src/ui/components/OAuthConsentView.tsx`
- Modify: `src/App.tsx` (render `OAuthConsentView` when pathname is `/oauth/consent`, preserving return URL across login via `AuthModal`)
- Modify: `tests/backend/_helpers/mockEnv.ts` (add D1 table emulation for `mcp_oauth_clients`, `mcp_oauth_codes`, `mcp_oauth_tokens`, `mcp_api_keys`)
- Test: `tests/backend/mcp-oauth-and-keys.test.ts`

**Interfaces:**
- Consumes: `functions/api/_lib/auth.ts`, `functions/api/_lib/security.ts` (`sha256Hex`, `sha256Bytes`, `bytesToBase64Url`, `generateOpaqueToken`, `timingSafeEqualStrings`, `validateCsrfOrigin`, `checkRateLimit`), Task 5 (`useI18n`).
- Produces:
  - `functions/api/_lib/mcpAuth.ts`: `MCP_SCOPES = ['studio:read', 'studio:write', 'projects:write'] as const`, `authenticateMcpBearer(request: Request, env: PagesEnv): Promise<McpPrincipal | null>` (validates both OAuth access tokens and `grt_pat_...` keys via SHA-256 hash lookup), `hasMcpScope(principal: McpPrincipal, required: McpScope): boolean`, `verifyPkceS256(verifier: string, challenge: string): Promise<boolean>`.
  - Standard RFC 9728 / RFC 8414 / RFC 7591 / OAuth 2.1 endpoints + `/api/mcp/keys` CRUD + localized `OAuthConsentView`.

- [ ] **Step 1: Write the failing test**

Create `tests/backend/mcp-oauth-and-keys.test.ts` asserting:
1. `GET /.well-known/oauth-protected-resource` and `GET /.well-known/oauth-authorization-server` return valid RFC 9728 / RFC 8414 JSON advertising `S256`, `registration_endpoint`, and `MCP_SCOPES`.
2. Dynamic Client Registration (`POST /api/oauth/register`) accepts `http://127.0.0.1:*/callback`, `http://localhost:*/callback`, and valid `https://` redirect URIs, and rejects `javascript:` / open non-loopback `http://`.
3. Full OAuth 2.1 PKCE round-trip: register -> authorize consent (CSRF + logged-in session) -> exchange code + `code_verifier` for `access_token` (1h) + `refresh_token` (30d) -> `authenticateMcpBearer` resolves user + scopes -> refresh rotation issues new pair.
4. Review Focus #3: replaying an already-used authorization code fails; wrong PKCE `code_verifier` fails; mismatched `redirect_uri` fails; reusing a rotated-out refresh token revokes the entire `family_id` so the newer token is also rejected!
5. Personal API Key lifecycle: `POST /api/mcp/keys` returns plaintext `grt_pat_...` once, stores only SHA-256 hash in D1, authenticates via `authenticateMcpBearer`, and `DELETE /api/mcp/keys/:id` revokes it immediately.
6. `OAuthConsentView` renders client name, requested scopes, and Allow/Deny actions in `en` and `id` with `--studio-*` tokens and `GuratLogo`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/backend/mcp-oauth-and-keys.test.ts`
Expected: FAIL.

- [ ] **Step 3: Create migration `0005_ai_mcp_oauth.sql`, update `mockEnv.ts`, implement `mcpAuth.ts`, all `.well-known` + `/api/oauth/*` + `/api/mcp/keys*` endpoints, and `OAuthConsentView.tsx`**

Verify zero external npm dependencies in `functions/` and strict constant-time hash/PKCE verification.

- [ ] **Step 4: Run tests and verify build**

Run: `npm test -- tests/backend/mcp-oauth-and-keys.test.ts; npm run build`
Expected: PASS and clean build.

- [ ] **Step 5: Commit**

```bash
git add migrations/0005_ai_mcp_oauth.sql functions/api/_lib/mcpAuth.ts functions/.well-known/ functions/api/oauth/ functions/api/mcp/keys.ts functions/api/mcp/keys/ src/ui/components/OAuthConsentView.tsx src/App.tsx tests/backend/_helpers/mockEnv.ts tests/backend/mcp-oauth-and-keys.test.ts
git commit -m "feat(mcp-oauth): add D1 schema, OAuth 2.1 PKCE server, Personal API Keys, and consent UI"
```

---

### Task 9: Remote Cloud MCP Server (`/api/mcp`) with Live-to-Cloud Routing

**Files:**
- Create: `functions/api/_lib/mcpProtocol.ts`
- Create: `functions/api/_lib/mcpCloudRunner.ts`
- Create: `functions/api/mcp/index.ts`
- Test: `tests/backend/remote-mcp-server.test.ts`

**Interfaces:**
- Consumes: Task 1 (`GURAT_AI_TOOLS`, `GURAT_DRAWING_HANDBOOK`), Task 2 (`executeHeadlessTool`, `parseHeadlessProjectJson`, `serializeHeadlessProject`), Task 7 (`GuratAgentBridge` `/agent-bridge/dispatch`), Task 8 (`authenticateMcpBearer`, `hasMcpScope`), `functions/api/projects/` D1+R2 schema.
- Produces:
  - `POST /api/mcp` & `GET /api/mcp` (MCP Streamable HTTP JSON-RPC 2.0):
    - Unauthenticated -> HTTP 401 with `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource"`.
    - `initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/read`, `prompts/list`, `prompts/get`.
    - Tool execution checks scope (`studio:read` vs `studio:write` vs `projects:write`), attempts Live Bridge dispatch first, and transparently falls back to `mcpCloudRunner` (D1 + R2 + `HeadlessProjectExecutor`) when no live tab is connected, tagging every response with `executionMode: 'live' | 'cloud'`.

- [ ] **Step 1: Write the failing test**

Create `tests/backend/remote-mcp-server.test.ts` asserting:
1. Missing/invalid Bearer token returns HTTP 401 with exact `WWW-Authenticate: Bearer resource_metadata="..."` header.
2. `initialize` -> `tools/list` returns all 28 studio tools; `resources/list` + `resources/read` returns `gurat://guides/3d-drawing-handbook` and `gurat://brushes/catalog`; `prompts/list` + `prompts/get` returns `sketch-3d-scene`.
3. `tools/call` for `draw_strokes` when a live tab is connected dispatches to `GuratAgentBridge`, returns `executionMode: 'live'`, and `capture_viewport` returns an MCP `image` content block (`mimeType: 'image/png'`).
4. `tools/call` for `draw_strokes` when NO live tab is connected loads the user's Cloud Project from D1+R2, executes via `HeadlessProjectExecutor`, saves updated JSON to R2 + updates D1 `stroke_count`/`byte_size`, and returns `executionMode: 'cloud'`.
5. Review Focus #2: when a Cloud Project's `byte_size` exceeds `MAX_HEADLESS_MCP_PROJECT_BYTES` (4 MB) in Cloud Fallback, `/api/mcp` fails fast BEFORE calling `ASSETS_BUCKET.get()` / `JSON.parse` with structured `PROJECT_TOO_LARGE_FOR_HEADLESS` guidance to open the tab in Live mode.
6. Scope enforcement: a token holding only `studio:read` can call `inspect_scene` and `list_brushes`, and receives JSON-RPC forbidden error on `draw_strokes` or `manage_projects`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/backend/remote-mcp-server.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `mcpProtocol.ts`, `mcpCloudRunner.ts`, and `functions/api/mcp/index.ts`**

Ensure zero external npm dependencies and zero `three` imports in the Pages Functions graph. Support `manage_projects` (`list`, `create`, `save`, `rename`) directly in `mcpCloudRunner.ts` (including creating a new project from `STARTER_TEMPLATES` when the user has no cloud projects yet and invokes a drawing tool).

- [ ] **Step 4: Run tests and verify build**

Run: `npm test -- tests/backend/remote-mcp-server.test.ts; npm run build`
Expected: PASS and clean build.

- [ ] **Step 5: Commit**

```bash
git add functions/api/_lib/mcpProtocol.ts functions/api/_lib/mcpCloudRunner.ts functions/api/mcp/index.ts tests/backend/remote-mcp-server.test.ts
git commit -m "feat(mcp-server): implement Streamable HTTP /api/mcp with automatic live-to-cloud routing"
```

---

### Task 10: CLI Package Core, OAuth Loopback Login & Stdio Bridge (`packages/gurat-mcp`)

**Files:**
- Modify: `tsconfig.json` (add `"exclude": ["tests/mcp-cli"]` so browser/Pages `tsc --noEmit` stays free of Node globals while `packages/gurat-mcp/tsconfig.json` strictly typechecks CLI + `tests/mcp-cli`)
- Create: `packages/gurat-mcp/package.json` (`name: "@gurat/mcp-cli"`, `private: true`, bin `gurat-mcp: ./dist/cli.mjs`)
- Create: `packages/gurat-mcp/tsconfig.json` (`types: ["node"]`, includes `src` and `../../tests/mcp-cli`)
- Create: `packages/gurat-mcp/src/auth.ts`
- Create: `packages/gurat-mcp/src/remoteClient.ts`
- Create: `packages/gurat-mcp/src/stdioBridge.ts`
- Test: `tests/mcp-cli/stdio-and-auth.test.ts` (top directive `// @vitest-environment node`)

**Interfaces:**
- Consumes: Task 1 & Task 2 (`GURAT_AI_TOOLS`, `executeHeadlessTool`, `parseHeadlessProjectJson`, `serializeHeadlessProject`), Task 8 OAuth endpoints, Task 9 `/api/mcp` JSON-RPC 2.0 protocol.
- Produces:
  - `packages/gurat-mcp/src/auth.ts`: `getCredentialsPath()`, `loadCredentials()`, `saveCredentials(creds)` (`0600` on POSIX), `clearCredentials()`, `runOAuthLoopbackLogin(origin: string, opts?)`, `refreshAccessToken(origin: string, creds)`.
  - `packages/gurat-mcp/src/remoteClient.ts`: `GuratRemoteMcpClient` (`rpc(method, params)` with auto-refresh on 401 and Bearer auth for OAuth or `grt_pat_...`).
  - `packages/gurat-mcp/src/stdioBridge.ts`: `createStdioMcpServer({ client?, localFilePath?, stdin, stdout })` handling newline-delimited JSON-RPC 2.0 over stdio (forwarding to remote `/api/mcp`, or mutating `--local-file <path.gurat>` offline via `HeadlessProjectExecutor`).

- [ ] **Step 1: Write the failing test**

Create `tests/mcp-cli/stdio-and-auth.test.ts` asserting:
1. `saveCredentials` / `loadCredentials` round-trips inside a temp config directory and clears cleanly on `clearCredentials`.
2. `GuratRemoteMcpClient` sends Bearer token to `/api/mcp` and automatically refreshes via `/api/oauth/token` once on HTTP 401 before retrying.
3. `createStdioMcpServer` in remote mode relays `initialize`, `tools/list`, and `tools/call` cleanly over mocked readable/writable streams.
4. `createStdioMcpServer` in `--local-file` mode reads/mutates/writes a real `.gurat` JSON file on disk using `HeadlessProjectExecutor` with zero network calls.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/mcp-cli/stdio-and-auth.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `packages/gurat-mcp` package scaffolding, `auth.ts`, `remoteClient.ts`, and `stdioBridge.ts`**

Use Node.js built-ins only (`node:http`, `node:crypto`, `node:fs/promises`, `node:path`, `node:os`, `node:readline`, global `fetch`) so `@gurat/mcp-cli` has zero runtime npm dependencies!

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/mcp-cli/stdio-and-auth.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/gurat-mcp/package.json packages/gurat-mcp/tsconfig.json packages/gurat-mcp/src/auth.ts packages/gurat-mcp/src/remoteClient.ts packages/gurat-mcp/src/stdioBridge.ts tests/mcp-cli/stdio-and-auth.test.ts
git commit -m "feat(mcp-cli): add OAuth loopback login, credential store, and stdio MCP bridge"
```

---

### Task 11: Multi-Agent Global Installer (`install`, `status`, `doctor`, `logout`, `uninstall`) & Standalone Bundle

**Files:**
- Create: `packages/gurat-mcp/src/agentTargets.ts`
- Create: `packages/gurat-mcp/src/configMergers.ts`
- Create: `packages/gurat-mcp/src/cli.ts`
- Create: `packages/gurat-mcp/scripts/build.mjs` (runs `tsc -p packages/gurat-mcp/tsconfig.json --noEmit` and bundles `src/cli.ts` + `HeadlessProjectExecutor` into standalone `packages/gurat-mcp/dist/cli.mjs` using Vite/Rollup already installed in root `devDependencies`, verifying zero `../../src` runtime imports!)
- Modify: `package.json` (add root scripts `mcp:build`, `mcp:cli`, `mcp:install`)
- Test: `tests/mcp-cli/global-installer.test.ts` (top directive `// @vitest-environment node`)

**Interfaces:**
- Consumes: Task 10 (`auth.ts`, `remoteClient.ts`, `stdioBridge.ts`).
- Produces:
  - `packages/gurat-mcp/src/agentTargets.ts`: OS-aware config paths for `claude` (`~/.claude.json`), `codex` (`~/.codex/config.toml`), `antigravity` (`~/.gemini/antigravity/mcp_config.json`), `opencode` (`~/.config/opencode/opencode.json` / `%APPDATA%\opencode\opencode.json`), `droid` (`~/.factory/mcp.json`).
  - `packages/gurat-mcp/src/configMergers.ts`: `mergeJsonMcpConfig`, `removeJsonMcpConfig`, `mergeCodexTomlConfig`, `removeCodexTomlConfig`, `installAgentConfigs(opts)` (creates `.bak`, supports `--dry-run`, uses Remote HTTP `<origin>/api/mcp` in `auto` mode where supported and resolved `node <abs-cli.mjs> serve` in `stdio` mode, never hardcoding unpublished `npx gurat-mcp`).
  - `packages/gurat-mcp/dist/cli.mjs`: Executable standalone bundle (`install`, `login`, `logout`, `serve`, `status`, `doctor`, `uninstall`, `--print-config`).

- [ ] **Step 1: Write the failing test**

Create `tests/mcp-cli/global-installer.test.ts` asserting:
1. Installing into temp fixtures for **Claude Code, Codex, Antigravity, OpenCode, and Droid CLI** writes valid `gurat` entries for all 5 agents.
2. Review Focus #5: existing unrelated MCP servers in each JSON and TOML file remain intact, `.bak` backups are created before writing, `uninstall` removes ONLY the `gurat` entry while keeping other servers intact, and a corrupted JSON/TOML file returns an error without overwriting or truncating the file!
3. `--dry-run` computes planned edits without modifying disk.
4. Generated `stdio` config uses the resolved CLI path (or explicit `--command`), NEVER an unpublished `npx -y gurat-mcp` command.
5. Running `npm run mcp:build` produces `packages/gurat-mcp/dist/cli.mjs` with zero `../../src` imports, and `node packages/gurat-mcp/dist/cli.mjs --help` exits 0.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/mcp-cli/global-installer.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `agentTargets.ts`, `configMergers.ts`, `cli.ts`, `scripts/build.mjs`, and root `package.json` scripts**

Implement clean, zero-dependency JSON and section-aware TOML merger (`[mcp_servers.gurat]` and `[mcp_servers.gurat.*]` replacement/removal preserving surrounding tables and comments). Bundle `dist/cli.mjs` cleanly via Vite's bundled `esbuild`/Rollup API already present in root `node_modules`.

- [ ] **Step 4: Build CLI bundle and run tests**

Run: `npm run mcp:build; npm test -- tests/mcp-cli/global-installer.test.ts tests/mcp-cli/stdio-and-auth.test.ts`
Expected: PASS and standalone bundle verified.

- [ ] **Step 5: Commit**

```bash
git add packages/gurat-mcp/ package.json tests/mcp-cli/global-installer.test.ts
git commit -m "feat(mcp-cli): add global multi-agent installer, safe config mergers, and standalone bundle"
```

---

### Task 12: End-to-End Verification, Full Regression Suite & Antislop Delivery Gate

**Files:**
- Create: `tests/ui/ai-and-mcp-e2e.test.tsx`
- Modify: any defect discovered during verification (only within scope)

**Interfaces:**
- Consumes: All tasks 1 through 11.
- Produces: End-to-end integration test coverage, green full test suite, green `npm run build` + `npm run mcp:build`, live browser click-through evidence across Light & Dark themes and mobile/desktop breakpoints, and complete Antislop Delivery Gate PASS report.

- [ ] **Step 1: Write end-to-end integration test**

Create `tests/ui/ai-and-mcp-e2e.test.tsx` exercising:
1. Full in-app AI flow: open `AiStudioDrawer` -> trigger starter prompt -> mocked `/api/ai/chat` emits `run_studio_batch` (`manage_canvases_and_layers` + `draw_strokes` + `set_environment_and_lights`) -> strokes appear in `GuratEngine` -> click `Undo AI Step` -> strokes removed cleanly.
2. Full MCP Live Bridge + OAuth flow: open `SettingsModal > AI & MCP` -> switch agent tabs (Claude Code, Codex, Antigravity, OpenCode, Droid CLI) -> create & revoke API Key -> toggle Live Bridge -> live RPC mutates canvas and logs activity in drawer.
3. Full `/oauth/consent` approval flow in both `en` and `id`.

- [ ] **Step 2: Run full test suite and production builds**

Run: `npm test; npm run build; npm run mcp:build`
Expected: All unit/integration tests PASS, `tsc --noEmit` PASS, `vite build` PASS, `mcp:build` PASS.

- [ ] **Step 3: Live browser verification & Antislop Delivery Gate (R-35, R-02..R-40)**

Start `npm run dev` briefly (or inspect with headless Playwright/DevTools) and click through every interactive control in both **Light** and **Dark** themes and **Mobile (390px)** + **Desktop (1440px)** viewports:
- `TopBar` -> `Gurat AI` button opens/closes drawer (`Escape` works, focus ring visible, zero console errors)
- `AiStudioDrawer` -> provider selector, starter prompt click, Stop button, Undo AI Step, vision toggle, Empty/Loading/Error states
- `SettingsModal` -> Workspace language toggle (`en` <-> `id`), `AI & MCP` tab, OpenRouter button, BYOK form + Test Connection, Ollama Detect, Remote MCP Copy, every agent tab Copy button, Live Bridge toggle, API Keys create/revoke
- `/oauth/consent` -> Allow/Deny keyboard navigation and contrast
Record concrete click-through evidence and verify all 4 blocks of the Antislop Delivery Gate are PASS (zero em dashes, zero dead controls, zero contrast/overflow issues).

- [ ] **Step 4: Final commit**

```bash
git add tests/ui/ai-and-mcp-e2e.test.tsx
git commit -m "test(ai-mcp): add end-to-end integration tests and verify delivery gate"
```
