# Gurat Phase 2 (Wave 2A — Hybrid Feather 3D + Mental Canvas Studio) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement Wave 2A of **Gurat Phase 2**, unifying **Mental Canvas Draw**'s 2.5D multi-plane `Canvases` (nested 2D layers, opaque vector matte fills, 1-click Shadow-Box Portal Frame, visual `Bookmarks` camera flythrough) with **Feather 3D**'s atmosphere & studio controls (interactive Sun/Moon Trackball, Toon Shading, Two-Pass Glow-Mask Selective Bloom, Paper Grain, Lens `mm`, Context Fade / `Ref` Ghosting) on top of Gurat Phase 1.

**Architecture:** Extends the decoupled imperative Three.js engine (`src/engine/`) with `CanvasPlaneManager` (canvas-local 3D container hierarchy coexisting with reusable 3D Guides), `FillGeometryBuilder` (`ShapeUtils.triangulateShape` vector fills with cutout holes), `PostProcessingPipeline` (lazy zero-overhead bypass + half-res black-occluder glow-mask `UnrealBloomPass` + procedural Paper Grain), and `BookmarkSequencer` (shortest-angle spherical flythrough with transient lighting blend), backed by backward-compatible `.gurat` schema v2 (`v1` auto-upgrades cleanly) and collapsible minimalist React/Tailwind HUD controls.

**Tech Stack:** Vite, TypeScript, React 19, Tailwind CSS v4, Zustand, Three.js (`three@^0.188.0`, `EffectComposer`, `UnrealBloomPass`, `ShaderPass`, `OutputPass`, `TransformControls`), `three-mesh-bvh`, Lucide React, Vitest, `@testing-library/react`, `fake-indexeddb`.

**Spec:** [docs/superpowers/specs/2026-12-29-gurat-phase2-hybrid-studio-design.md](../specs/2026-12-29-gurat-phase2-hybrid-studio-design.md)

---

## Global Constraints

- Client-only browser runtime (WebGL2 via Three.js, IndexedDB, Pointer Events API); zero backend, zero login, zero external runtime CDN dependencies.
- Backward-compatible `.gurat` storage: `GuratSerializer` MUST load both `schemaVersion: 1` (preserving exact v1 `camera.fov` such as `45°`) and `schemaVersion: 2`, writing `schemaVersion: 2` with 4-decimal numeric rounding; Wave 2B seams (`hinge`, `hingeAngles`, `lights`, `dofEnabled`, `dofFocus`, `dofAperture`, `ToolId: 'liquify'`) preserved cleanly.
- Zero-overhead post-processing bypass: whenever `bloomEnabled`, `paperGrainEnabled`, and `dofEnabled` are all `false`, render directly via `renderer.render(scene, camera)` without invoking `EffectComposer`.
- Two-Pass Glow-Mask Selective Bloom: non-glow geometry renders as black depth occluders into a half-res glow target so ANY saturated `mode === 'glow'` color (red `#ff0000`, blue `#0000ff`, yellow) blooms cleanly with zero white-paper background washout.
- Single canonical lens field: `CameraState.fov` is the sole stored lens value (`MIN_FOV = 10°` to support `120mm` telephoto); UI derives `focalLengthMm = 12 / Math.tan(fovRad / 2)`.
- Orthogonal Group × Canvas rules: visibility & lock intersect strictly; opacity multiplies cleanly; `Ref` ghost mode is a non-destructive override (`0.25` opacity + locked + subtle tint); temporary `Context Fade` dimming (`0.22`) is ALWAYS excluded from PNG/JPG/GLB exports and Bookmark thumbnails.
- Deleting a `CanvasPlane` (or `CanvasLayer`) cascade-deletes all owned strokes & fills as one atomic undoable `EngineCommand`; deleting a `3D Guide` still preserves strokes (reusable stencil).
- Centerline `Erase` ignores `FillPolygon`s (protecting walls/clouds while erasing ink on top); `Vacuum` and `Select → Delete` delete hit `FillPolygon`s.
- Minimalist UI: `Canvases` rail and `Bookmarks` filmstrip stay collapsed as compact toggle pills until opened or populated; all interactive controls preserve `>= 40px` touch hit targets; zero per-pointer-move React re-renders during drawing/flythrough.

## Review Focus

1. **Canvas `clipToBounds` draw-time clamping & non-destructive `Ref` ghost toggle:** Clamping must constrain out-of-bounds points strictly to `[±width/2, ±height/2]`, and toggling `Ref` ON then OFF must restore exact prior `opacity` and `locked` values while `Context Fade` stays excluded on `forExport: true` — pinned in **Task 2**.
2. **Degenerate, duplicate, or tiny closed contours in `FillGeometryBuilder`:** Drawing a `< 3`-point tap, collinear line, or repeated-vertex loop with the `Fill` tool must return safe empty geometry (zero NaN, zero triangulation crash) — pinned in **Task 3**.
3. **Raycasting through a Shadow-Box Portal Frame's cutout hole:** Clicking inside the open rectangular window of a Portal Frame must NOT hit the portal's outer `FillPolygon` so artists can select and interact with deeper planes right through the window — pinned in **Task 3**.
4. **Zero-overhead post-processing bypass & saturated glow separation:** When Bloom/Grain/DoF are OFF, `PostProcessingPipeline.render()` must call `renderer.render(scene, camera)` directly without touching `EffectComposer`; when Bloom is ON, only `mode === 'glow'` meshes render into the glow mask while non-glow meshes act as black occluders — pinned in **Task 4**.
5. **Shortest-angle azimuth wrap across `±π` & transient Bookmark lighting:** Flying from `azimuth = 3.0` rad to `-3.0` rad must sweep the short `~0.28` rad arc rather than spinning `6.0` rad backwards, and bookmark lighting blends must remain transient (zero Undo entries or `mutated` auto-save storms) — pinned in **Task 5**.

---

## File Structure

```text
E:\BIGprojek\gurat\
├── src/
│   ├── engine/
│   │   ├── core/
│   │   │   ├── types.ts                      # Modify: v2 schema types (Canvases, Fills, Bookmarks, Lights, Hinges, Env)
│   │   │   ├── CameraRig.ts                  # Modify: MIN_FOV=10°, mm<->fov helpers, dynamic interior-safe near plane
│   │   │   └── GuratEngine.ts                # Modify: Fix TransformControls blur/cancel desync; integrate Wave 2A subsystems
│   │   ├── stage/
│   │   │   └── StageManager.ts               # Modify: Group opacity & non-destructive Ref ghosting
│   │   ├── canvases/
│   │   │   └── CanvasPlaneManager.ts         # Create: 2.5D CanvasPlanes, nested 2D Layers, local raycast, Group×Canvas rules
│   │   ├── fills/
│   │   │   └── FillGeometryBuilder.ts        # Create: ShapeUtils triangulation, holes, Shadow-Box Portal Frame, 2D hit-test
│   │   ├── brushes/
│   │   │   └── StrokeMaterialFactory.ts      # Modify: shared uToonEnabled 3-band cel ramp, fill materials, opacity/ref multipliers
│   │   ├── rendering/
│   │   │   └── PostProcessingPipeline.ts     # Create: zero-overhead bypass, two-pass glow-mask bloom, paper grain pass
│   │   ├── camera/
│   │   │   └── BookmarkSequencer.ts          # Create: Bookmarks CRUD, shortest-angle flythrough, transient lighting blend
│   │   ├── tools/
│   │   │   └── ToolController.ts             # Modify: FillPolygon CRUD/selection/mirror/transform/restyle, Vacuum-only fill delete
│   │   └── export/
│   │       └── SceneExporter.ts              # Modify: include visible FillPolygons & canvas world transforms in GLB
│   ├── storage/
│   │   └── GuratSerializer.ts                # Modify: v1->v2 upgrade & v2 compact round-trip serialization
│   ├── ui/
│   │   ├── store/
│   │   │   └── useGuratStore.ts              # Modify: canvasesRailOpen, bookmarksOpen, layersOpen UI state
│   │   └── components/
│   │       ├── CanvasesRail.tsx              # Create: collapsible Mental Canvas thumbnail rail + nested Layers popover
│   │       ├── SunTrackball.tsx              # Create: spherical Sun/Moon trackball with live az°/el° readout
│   │       ├── FocalLengthPill.tsx           # Create: floating 35mm focal length pill & lens presets
│   │       ├── BookmarksBar.tsx              # Create: collapsible visual thumbnail filmstrip + Shutter + Play/Speed bar
│   │       ├── TopBar.tsx                    # Modify: Fill tool pill, Context Fade button, FocalLengthPill slot
│   │       ├── StageDrawer.tsx               # Modify: Group opacity/Ref ghosting + upgraded Back tab (Trackball/Toon/Bloom/Grain)
│   │       ├── BottomContextDock.tsx         # Modify: Canvas Plane & Portal Frame quick triggers + canvas/fill selection dock
│   │       └── ColorMaterialPopover.tsx      # Modify: 1-tap "Match Background / Cloud White" matte swatch
│   └── App.tsx                               # Modify: mount CanvasesRail & BookmarksBar, F/C shortcuts, v2 hydration
└── tests/
    ├── engine/canvases/canvas-plane-manager.test.ts
    ├── engine/fills/fill-geometry.test.ts
    ├── engine/rendering/rendering-pipeline.test.ts
    ├── engine/camera/bookmark-sequencer.test.ts
    ├── engine/tools/phase2a-tools.test.ts
    └── ui/phase2a-hud.test.tsx
```

---

### Task 1: Schema v2 Types, Backward-Compatible `GuratSerializer` (v1→v2) & Phase 1 `TransformControls` Hardening

**Files:**
- Modify: `src/engine/core/types.ts`
- Modify: `src/storage/GuratSerializer.ts`
- Modify: `src/engine/core/GuratEngine.ts` (Phase 1 `TransformControls` `window blur` / `pointercancel` / `setShowGizmo(false)` / `setTransformMode` desync fix)
- Modify: `tests/engine/core/core.test.ts`
- Modify: `tests/storage/storage.test.ts`

**Interfaces:**
- Consumes: existing Phase 1 `types.ts`, `GuratSerializer.ts`, `GuratEngine.ts`
- Produces:
  - `src/engine/core/types.ts`: `HingeConfig`, `CanvasLayerData`, `CanvasPlaneData`, `FillPolygonData`, `CameraBookmark`, `SceneLightData`, `SunMode = 'sun' | 'moon'`, extended `StrokeData` (`canvasId?`, `canvasLayerId?`), `GroupData` (`opacity`, `isReference`), `EnvironmentConfig` (`sunMode`, `toonShading`, `bloomEnabled`, `bloomStrength`, `paperGrainEnabled`, `paperGrainIntensity`, `contextFadeEnabled`, `dofEnabled`, `dofFocus`, `dofAperture`), `ToolId` (`'draw' | 'shape' | 'fill' | 'erase' | 'vacuum' | 'select' | 'liquify'`), `GuratProject` (`schemaVersion: 2`, `activeCanvasId`, `canvases`, `fills`, `bookmarks`, `lights`, default `camera.fov = 37.8493` ≈ `35mm`).
  - `src/storage/GuratSerializer.ts`: accepts `schemaVersion === 1 || schemaVersion === 2`, auto-upgrades v1 projects to `schemaVersion: 2` while preserving v1's exact `camera.fov` (e.g. `45`), serializes v2 with 4-decimal rounding.
  - `src/engine/core/GuratEngine.ts`: cancels/finalizes active `TransformControls` gizmo drag cleanly on `window` `blur`, canvas `pointercancel`, `setShowGizmo(false)`, `setTransformMode()`, and `updateSelectionOverlay()` before disabling/detaching `transformControls`.

- [ ] **Step 1: Write failing tests in `tests/engine/core/core.test.ts` and `tests/storage/storage.test.ts`**

Add tests asserting:
- `createDefaultProject('p2')` returns `schemaVersion: 2`, `camera.fov` ≈ `37.85` (35mm), `groups[0].opacity === 1`, `groups[0].isReference === false`, `canvases: []`, `fills: []`, `bookmarks: []`, `lights: []`, `activeCanvasId: null`, and `environment.sunMode === 'sun'`.
- `deserializeGuratProject(v1Json)` with `schemaVersion: 1` and `camera.fov: 45` succeeds (`ok: true`), upgrades to `schemaVersion: 2`, preserves `camera.fov === 45`, and defaults `canvases: []`, `fills: []`, `bookmarks: []`, `lights: []`, `groups[0].opacity === 1`, `groups[0].isReference === false`.
- `serializeGuratProject` + `deserializeGuratProject` round-trips a `schemaVersion: 2` project containing a `CanvasPlaneData` (with 2 `CanvasLayerData`s + `hinge`), a `FillPolygonData` (with `holes`), a `CameraBookmark` (with `environmentOverride`), and a `SceneLightData` within 4 decimals.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/engine/core/core.test.ts tests/storage/storage.test.ts`
Expected: FAIL on v2 fields and v1→v2 upgrade assertions.

- [ ] **Step 3: Implement schema v2 in `types.ts`, v1→v2 codec in `GuratSerializer.ts`, and `TransformControls` lifecycle hardening in `GuratEngine.ts`**

- Update all Phase 1 factory call sites (`StageManager.ts`, `GuratEngine.ts`, tests) cleanly for new required `GroupData` / `EnvironmentConfig` fields (`opacity: 1`, `isReference: false`, etc.).
- In `GuratEngine.ts`, attach `window` `'blur'` and `renderer.domElement` `'pointercancel'` handlers calling `cancelActiveGizmoDrag()`, call `cancelActiveGizmoDrag()` in `setShowGizmo(false)`, `setTransformMode()`, and before `transformControls.detach()`/`enabled = false` in `updateSelectionOverlay()`, and clean up those listeners in `dispose()`.

- [ ] **Step 4: Run full test suite & typecheck**

Run: `npx vitest run && npx tsc --noEmit`
Expected: PASS (all existing + new tests pass, 0 TS errors).

- [ ] **Step 5: Commit**

```bash
git add src/ tests/
git commit -m "feat(core): upgrade .gurat schema to v2 with v1 migration and harden TransformControls lifecycle"
```

---

### Task 2: Hybrid 2.5D `CanvasPlaneManager` & Group Opacity / `Ref` Ghosting

**Files:**
- Create: `src/engine/canvases/CanvasPlaneManager.ts`
- Modify: `src/engine/stage/StageManager.ts`
- Test: `tests/engine/canvases/canvas-plane-manager.test.ts`

**Interfaces:**
- Consumes: `CanvasPlaneData`, `CanvasLayerData`, `GroupData`, `Vec3` from `src/engine/core/types.ts`; `StageManager` from `src/engine/stage/StageManager.ts`
- Produces:
  - `src/engine/stage/StageManager.ts`: adds `setGroupOpacity(id: string, opacity: number): void` and `toggleGroupReference(id: string): void` (non-destructive override preserving prior `opacity` and `locked`; `isGroupEditable` returns `false` when `isReference === true`).
  - `src/engine/canvases/CanvasPlaneManager.ts`:
    - `export interface CanvasHit { localPos: Vec3; worldPos: Vec3; worldNormal: Vec3; canvasId: string; layerId: string; clamped: boolean }`
    - `export interface EffectiveRenderState { visible: boolean; editable: boolean; opacityMultiplier: number; refTinted: boolean }`
    - `export class CanvasPlaneManager { readonly root: THREE.Group; constructor(); createViewAlignedCanvas(camera: THREE.Camera, target: THREE.Vector3, name?: string, size?: [number, number]): CanvasPlaneData; createParallelCanvas(sourceId: string, depthOffset: number, name?: string): CanvasPlaneData | null; createPerpendicularCanvas(camera: THREE.Camera, target: THREE.Vector3, axis?: 'x' | 'z', name?: string): CanvasPlaneData; createPortalFrameCanvas(camera: THREE.Camera, target: THREE.Vector3, distanceInFront?: number): CanvasPlaneData; getCanvases(): CanvasPlaneData[]; getCanvas(id: string): CanvasPlaneData | undefined; getCanvasGroup(id: string): THREE.Group | undefined; getActiveCanvasId(): string | null; setActiveCanvas(id: string | null): void; setCanvasVisible(id: string, visible: boolean): void; setCanvasLocked(id: string, locked: boolean): void; setCanvasClipToBounds(id: string, clip: boolean): void; renameCanvas(id: string, name: string): void; transformCanvas(id: string, position: Vec3, rotation: Vec3, scale: Vec3): void; deleteCanvas(id: string): boolean; addLayer(canvasId: string, name?: string): CanvasLayerData | null; setActiveLayer(canvasId: string, layerId: string): void; renameLayer(canvasId: string, layerId: string, name: string): void; setLayerVisible(canvasId: string, layerId: string, visible: boolean): void; setLayerLocked(canvasId: string, layerId: string, locked: boolean): void; setLayerOpacity(canvasId: string, layerId: string, opacity: number): void; toggleLayerReference(canvasId: string, layerId: string): void; reorderLayer(canvasId: string, layerId: string, targetIndex: number): void; deleteLayer(canvasId: string, layerId: string): boolean; getLayerZOffset(canvasId: string, layerId: string, isFill?: boolean): number; worldToCanvasLocal(canvasId: string, worldPos: Vec3): Vec3 | null; canvasLocalToWorld(canvasId: string, localPos: Vec3): Vec3 | null; raycastActiveCanvas(ray: THREE.Ray): CanvasHit | null; pickCanvasAtRay(ray: THREE.Ray): string | null; evaluateEffectiveRenderState(params: { groupId: string; canvasId: string | null; canvasLayerId: string | null; stage: StageManager; contextFadeEnabled: boolean; forExport?: boolean }): EffectiveRenderState; serialize(): { canvases: CanvasPlaneData[]; activeCanvasId: string | null }; hydrate(data: { canvases: CanvasPlaneData[]; activeCanvasId: string | null }): void; dispose(): void; }`

- [ ] **Step 1: Write failing tests in `tests/engine/canvases/canvas-plane-manager.test.ts`**

Includes **Review Focus #1** (`clipToBounds` clamping, non-destructive `Ref` ghosting, and `Context Fade` exclusion on export):
- Creating view-aligned, parallel (`±1.0` depth offset), perpendicular, and portal-frame canvases with valid world matrices and nested default layer (`Layer 1`).
- Layer CRUD: adding, reordering, preventing deletion of the last layer, deterministic `getLayerZOffset` (`layer 1 > layer 0`, `fill < stroke` on same layer).
- **Review Focus #1:** `raycastActiveCanvas` with `clipToBounds: true` clamps out-of-bounds ray hits strictly to `[-width/2, width/2]` × `[-height/2, height/2]` (`clamped: true`); `toggleLayerReference` and `stage.toggleGroupReference` set `opacityMultiplier <= 0.25`, `editable: false`, `refTinted: true`, and toggling OFF restores exact prior `opacity` and `locked`!
- Orthogonal Group × Canvas evaluation: `visible` intersects Group + Canvas + Layer; `contextFadeEnabled: true` dims inactive canvas/group to `0.22`, while `forExport: true` restores full non-faded opacity.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/engine/canvases/canvas-plane-manager.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `CanvasPlaneManager.ts` and update `StageManager.ts`**

Implement `CanvasPlaneManager` with translucent subtle grid frame visuals (`frameMesh` marked `userData.isCanvasOverlay = true` so exports hide frames cleanly while keeping child artwork groups visible!), world↔local transform helpers, and exact orthogonal evaluation rules.

- [ ] **Step 4: Run tests & typecheck**

Run: `npx vitest run && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/engine/canvases/ src/engine/stage/StageManager.ts tests/engine/canvases/
git commit -m "feat(canvases): add 2.5D CanvasPlaneManager with nested layers, bounds clamp, and Ref/Context Fade rules"
```

---

### Task 3: Vector Matte `FillGeometryBuilder` & Shadow-Box Portal Frame Generator

**Files:**
- Create: `src/engine/fills/FillGeometryBuilder.ts`
- Test: `tests/engine/fills/fill-geometry.test.ts`

**Interfaces:**
- Consumes: `FillPolygonData`, `StrokeData`, `StrokeMaterialConfig`, `Vec3` from `src/engine/core/types.ts`
- Produces:
  - `src/engine/fills/FillGeometryBuilder.ts`:
    - `export function sanitizeContour2D(points: ReadonlyArray<[number, number]>, minDist?: number): Array<[number, number]>`
    - `export function computePlaneBasis(normal: Vec3, preferredTangent?: Vec3): { normal: THREE.Vector3; tangent: THREE.Vector3; bitangent: THREE.Vector3 }`
    - `export function projectWorldPointsToPlane2D(worldPoints: readonly Vec3[], origin: Vec3, normal: Vec3, tangent?: Vec3): { origin: Vec3; normal: Vec3; tangent: Vec3; contour: Array<[number, number]> }`
    - `export function buildFillGeometry(fill: FillPolygonData): THREE.BufferGeometry`
    - `export function isPointInFillPolygon(point2D: [number, number], contour: ReadonlyArray<[number, number]>, holes?: ReadonlyArray<ReadonlyArray<[number, number]>>): boolean`
    - `export function raycastFillPolygon(ray: THREE.Ray, fill: FillPolygonData, worldMatrix?: THREE.Matrix4): { worldPos: Vec3; distance: number } | null`
    - `export function createPortalFrameArtwork(opts: { canvasId: string; layerId: string; groupId: string; backgroundColor: string; borderColor?: string; outerSize?: number; holeSize?: number; fillId: string; borderStrokeId: string }): { fill: FillPolygonData; borderStroke: StrokeData }`

- [ ] **Step 1: Write failing tests in `tests/engine/fills/fill-geometry.test.ts`**

Includes **Review Focus #2** (degenerate contours) and **Review Focus #3** (Portal Frame cutout hole pass-through):
- Triangulates a closed 2D polygon into a valid indexed `THREE.BufferGeometry` with finite `position`, `normal`, and planar `uv` attributes.
- **Review Focus #2:** `< 3` points, all-duplicate points, and collinear 3-point lines return an empty `BufferGeometry` (`position.count === 0`) without throwing or emitting NaN.
- **Review Focus #3:** `createPortalFrameArtwork` generates a `3.2 × 3.2` matte frame with a `2.0 × 2.0` centered hole:
  - `isPointInFillPolygon([1.3, 0], fill.contour, fill.holes)` returns `true` (border hit),
  - `isPointInFillPolygon([0, 0], fill.contour, fill.holes)` returns `false` (center window passes through!),
  - `raycastFillPolygon` aimed at `[0, 0, 0]` returns `null` (center window), while aimed at `[1.3, 0, 0]` returns a valid hit!

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/engine/fills/fill-geometry.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/engine/fills/FillGeometryBuilder.ts`**

Use `THREE.ShapeUtils.triangulateShape` with CCW outer contour normalization and CW hole normalization, clean planar UVs (`u = x * 0.5 + 0.5`, `v = y * 0.5 + 0.5`), and exact 2D point-in-polygon testing across outer contour minus holes.

- [ ] **Step 4: Run tests & typecheck**

Run: `npx vitest run && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/engine/fills/ tests/engine/fills/
git commit -m "feat(fills): add triangulated vector FillGeometryBuilder and Shadow-Box Portal Frame generator"
```

---

### Task 4: Toon Shading Injection & Two-Pass Glow-Mask `PostProcessingPipeline` (Selective Bloom + Paper Grain)

**Files:**
- Modify: `src/engine/brushes/StrokeMaterialFactory.ts`
- Create: `src/engine/rendering/PostProcessingPipeline.ts`
- Test: `tests/engine/rendering/rendering-pipeline.test.ts`

**Interfaces:**
- Consumes: `StrokeMaterialConfig`, `GrainTextureId` from `src/engine/core/types.ts`; `BrushTextureFactory` from `src/engine/brushes/BrushTextureFactory.ts`
- Produces:
  - `src/engine/brushes/StrokeMaterialFactory.ts`:
    - Shared global `uToonEnabled` uniform controlled via `setToonEnabled(enabled: boolean): void` and `isToonEnabled(): boolean` (updates all active `shaded`/`cutout` materials in 1 frame with zero shader recompilation!).
    - `createFillMaterial(config: StrokeMaterialConfig): THREE.Material` (uses `'solid'` grain + `polygonOffset: true` to prevent z-fighting with strokes).
    - `applyRenderModifiers(material: THREE.Material, baseOpacity: number, opacityMultiplier: number, refTinted: boolean): void` (applies Group×Canvas opacity & subtle cool-blue `Ref` ghost tint non-destructively without losing base material color/opacity).
  - `src/engine/rendering/PostProcessingPipeline.ts`:
    - `export interface PostProcessConfig { bloomEnabled: boolean; bloomStrength: number; paperGrainEnabled: boolean; paperGrainIntensity: number; }`
    - `export const GURAT_GLOW_TAG = 'guratGlow';`
    - `export class PostProcessingPipeline { constructor(renderer: THREE.WebGLRenderer, width?: number, height?: number, dpr?: number); setConfig(patch: Partial<PostProcessConfig>): void; getConfig(): PostProcessConfig; isBypassed(): boolean; resize(width: number, height: number, dpr: number): void; render(scene: THREE.Scene, camera: THREE.Camera, opts?: { skipPaperGrain?: boolean }): void; dispose(): void; }`

- [ ] **Step 1: Write failing tests in `tests/engine/rendering/rendering-pipeline.test.ts`**

Includes **Review Focus #4** (zero-overhead bypass + selective glow-mask separation + live toon toggle):
- `StrokeMaterialFactory.setToonEnabled(true)` updates `uToonEnabled.value === 1` across already-created `shaded` and `fill` materials without recreating materials, and `applyRenderModifiers` multiplies effective opacity and restores original color/opacity when `refTinted` flips back to `false`.
- **Review Focus #4:** `PostProcessingPipeline` with `bloomEnabled: false, paperGrainEnabled: false` reports `isBypassed() === true` and invokes `renderer.render(scene, camera)` directly without constructing/invoking `EffectComposer`.
- When `bloomEnabled: true`, `isBypassed() === false`; glow-mask material swap replaces non-glow meshes (`userData.guratMode !== 'glow'`) with the shared black depth-occluder material during the glow pass and restores every mesh's original material in `finally` (even if rendering throws!).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/engine/rendering/rendering-pipeline.test.ts`
Expected: FAIL.

- [ ] **Step 3: Update `StrokeMaterialFactory.ts` and implement `PostProcessingPipeline.ts`**

- In `StrokeMaterialFactory.ts`, inject 3-band smoothstep cel quantization guarded by `if (uToonEnabled > 0.5)` cleanly into `MeshStandardMaterial`'s `#include <lights_fragment_end>` (verified against Three.js r188 `ShaderLib.standard` chunks!), and keep base hex color cached in `material.userData.guratBaseColor` so `applyRenderModifiers` can tint/untint cleanly.
- In `PostProcessingPipeline.ts`, implement lazy allocation of half-res glow `WebGLRenderTarget`, `EffectComposer`, `UnrealBloomPass` (`threshold = 0.0`), additive bloom composite + procedural Paper Grain `ShaderPass`, and full `dispose()`.

- [ ] **Step 4: Run tests & typecheck**

Run: `npx vitest run && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/engine/brushes/StrokeMaterialFactory.ts src/engine/rendering/ tests/engine/rendering/
git commit -m "feat(rendering): add Toon shading, Ref/opacity modifiers, and two-pass glow-mask PostProcessingPipeline"
```

---

### Task 5: Focal Length (`mm`) Camera Enhancements & Unified `BookmarkSequencer`

**Files:**
- Modify: `src/engine/core/CameraRig.ts`
- Create: `src/engine/camera/BookmarkSequencer.ts`
- Test: `tests/engine/camera/bookmark-sequencer.test.ts`

**Interfaces:**
- Consumes: `CameraState`, `CameraBookmark`, `EnvironmentConfig` from `src/engine/core/types.ts`
- Produces:
  - `src/engine/core/CameraRig.ts`:
    - `export const SENSOR_HEIGHT_MM = 24;`
    - `export function fovToFocalLengthMm(fovDeg: number): number`
    - `export function focalLengthMmToFov(focalLengthMm: number): number`
    - Lower `MIN_FOV = 10` (supports `18mm–120mm`), add `getFocalLengthMm(): number`, `setFocalLengthMm(mm: number): void`, and dynamic interior-safe `camera.near = Math.max(0.015, Math.min(0.1, distance * 0.008))` inside `update()`.
  - `src/engine/camera/BookmarkSequencer.ts`:
    - `export type PlaybackSpeed = 0.5 | 1 | 2;`
    - `export interface SequencerFrameOutput { camera: CameraState; transientEnv: Partial<EnvironmentConfig> | null; activeIndex: number; progress: number; }`
    - `export class BookmarkSequencer { constructor(); getBookmarks(): CameraBookmark[]; addBookmark(bookmark: Omit<CameraBookmark, 'id'> & { id?: string }): CameraBookmark; updateBookmark(id: string, patch: Partial<Omit<CameraBookmark, 'id'>>): boolean; renameBookmark(id: string, name: string): void; reorderBookmark(id: string, targetIndex: number): void; deleteBookmark(id: string): boolean; getActiveIndex(): number; getSpeed(): PlaybackSpeed; setSpeed(speed: PlaybackSpeed): void; isPlaying(): boolean; isFlying(): boolean; flyToBookmark(id: string, currentCamera: CameraState, currentEnv: EnvironmentConfig): boolean; play(currentCamera: CameraState, currentEnv: EnvironmentConfig): boolean; pause(): void; stop(): void; interrupt(): void; stepNext(currentCamera: CameraState, currentEnv: EnvironmentConfig): boolean; stepPrev(currentCamera: CameraState, currentEnv: EnvironmentConfig): boolean; tick(dtSec: number): SequencerFrameOutput | null; getTransientEnvironment(): Partial<EnvironmentConfig> | null; clearTransientEnvironment(): void; serialize(): CameraBookmark[]; hydrate(bookmarks: CameraBookmark[]): void; }`

- [ ] **Step 1: Write failing tests in `tests/engine/camera/bookmark-sequencer.test.ts`**

Includes **Review Focus #5** (shortest-angle azimuth wrap across `±π`, `120mm` FOV, interior-safe near plane, transient lighting blend, and interruption):
- `focalLengthMmToFov(120)` ≈ `11.42°` accepted without clamping by `CameraRig.setFocalLengthMm(120)`; `fovToFocalLengthMm(focalLengthMmToFov(35))` ≈ `35`.
- `CameraRig` lowers `camera.near` cleanly (`<= 0.03`) when `distance` zooms close (`1.0`) for flying through portals/doorways.
- **Review Focus #5:** `flyToBookmark` from `azimuth = 3.0` to `azimuth = -3.0` sweeps across `±π` (`Math.abs(midFrame.camera.azimuth) > 3.0`), never backwards through `0`.
- `play()` interpolates across 3 bookmarks at `2x` speed in half the time of `1x`, smoothly blends `backgroundColor` & `lightAzimuth` in `transientEnv`, and `interrupt()` stops playback cleanly without mutating the base `EnvironmentConfig`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/engine/camera/bookmark-sequencer.test.ts`
Expected: FAIL.

- [ ] **Step 3: Update `CameraRig.ts` and implement `BookmarkSequencer.ts`**

Implement `cubicInOut` easing, shortest-angle azimuth delta `((b - a + 3*PI) % (2*PI)) - PI`, RGB hex color linear interpolation for sky/dusk-to-day transitions, and immediate `interrupt()` on user interaction.

- [ ] **Step 4: Run tests & typecheck**

Run: `npx vitest run && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/engine/core/CameraRig.ts src/engine/camera/ tests/engine/camera/
git commit -m "feat(camera): add mm focal length helpers, interior near-clipping, and BookmarkSequencer"
```

---

### Task 6: `ToolController`, `GuratEngine` & `SceneExporter` Full Wave 2A Integration

**Files:**
- Modify: `src/engine/tools/ToolController.ts`
- Modify: `src/engine/export/SceneExporter.ts`
- Modify: `src/engine/core/GuratEngine.ts`
- Test: `tests/engine/tools/phase2a-tools.test.ts`

**Interfaces:**
- Consumes: `CanvasPlaneManager` (Task 2), `FillGeometryBuilder` (Task 3), `StrokeMaterialFactory` & `PostProcessingPipeline` (Task 4), `CameraRig` & `BookmarkSequencer` (Task 5)
- Produces:
  - `src/engine/tools/ToolController.ts`:
    - Optional Fill & Canvas hooks on `ToolControllerHost` (`getFills`, `addFill`, `removeFill`, `replaceFill`, `canvases?: CanvasPlaneManager`) so existing Phase 1 tests remain 100% compatible without changes!
    - `commitFillPolygon(fill: FillPolygonData): FillPolygonData[]` (mirrors across world `MirrorPlaneConfig` when `mirror.enabled === true`; keeps twin on same canvas if coplanar within `1e-3`, else detaches twin to `canvasId: null`).
    - `applyEraseAt` ignores `FillPolygon`s; `applyVacuumAt` deletes hit `FillPolygon`s (respecting `isPointInFillPolygon` holes + Group×Canvas accessibility + Guide Isolation).
    - Selection, Delete, Restyle, Duplicate, and Transform support for `FillPolygon`s (`getSelectedFillIds()`, `setSelectedFills()`, `selectFillAtRay()`).
  - `src/engine/core/GuratEngine.ts`:
    - Integrates `CanvasPlaneManager`, `FillGeometryBuilder`, `PostProcessingPipeline`, `BookmarkSequencer`, Sun/Moon lighting mood (`sun` warm key vs `moon` cool indigo), crisp `ShadowMaterial` ground shadow catcher, `Context Fade` (temporarily suppressed during `exportImage`, `captureThumbnail`, `captureBookmarkThumbnail`, `exportGLB`), and atomic **Cascade-Delete `CanvasPlane`** (`deleteCanvas(id)` removes canvas + all owned strokes & fills in 1 Undo command!).
    - Updates `handleSelectAt` priority: strokes → fills (respecting cutout holes!) → canvas frame border/body → 3D guides.
    - Adds Wave 2A facade methods (`createCanvasPlane`, `createPortalFrame`, `setActiveCanvas`, `selectCanvasForTransform`, `deleteCanvas`, `addCanvasLayer`, `setActiveCanvasLayer`, `setCanvasLayerOpacity`, `toggleCanvasLayerReference`, `setCanvasLayerVisible`, `setCanvasLayerLocked`, `reorderCanvasLayer`, `deleteCanvasLayer`, `setGroupOpacity`, `toggleGroupReference`, `setContextFade`, `setFocalLengthMm`, `captureBookmark`, `flyToBookmark`, `playBookmarks`, `pauseBookmarks`, `stopBookmarks`, `stepBookmark`, `setBookmarkSpeed`, `reorderBookmark`, `deleteBookmark`, `updateBookmark`) and updates `EngineSnapshot` + `createDefaultEngineSnapshot()`.
  - `src/engine/export/SceneExporter.ts`: updates `exportSceneToGLB` to bake visible `FillPolygon` meshes (including canvas-parented world transforms) alongside visible strokes.

- [ ] **Step 1: Write failing tests in `tests/engine/tools/phase2a-tools.test.ts`**

Tests covering:
- Centerline `applyEraseAt` ignores `FillPolygon`s while `applyVacuumAt` deletes hit `FillPolygon`s (and skips clicks inside a Portal Frame's cutout hole!).
- `commitFillPolygon` with Live Mirror ON mirrors cleanly and reverts atomically on Undo.
- `restyleSelected` updates `FillPolygon` color/material/pattern non-destructively and reverts on Undo.
- `exportSceneToGLB` with a `FillPolygon` mesh (parented under a translated `CanvasPlane` `THREE.Group`) produces a valid binary GLB (`0x46546c67`).
- `createDefaultEngineSnapshot()` exposes Wave 2A defaults (`canvases: []`, `bookmarks: []`, `focalLengthMm` ≈ `35`, `contextFadeEnabled: false`).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/engine/tools/phase2a-tools.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement updates in `ToolController.ts`, `SceneExporter.ts`, and `GuratEngine.ts`**

Ensure `Fill` tool snaps to active `CanvasPlane`, planar `3D Guide`, or tangent plane at starting hit on curved `3D Guide`, shows live closed-loop preview, and cleanly interrupts `BookmarkSequencer` on any canvas pointer/wheel interaction.

- [ ] **Step 4: Run full test suite & typecheck**

Run: `npx vitest run && npx tsc --noEmit`
Expected: PASS (all Phase 1 + Wave 2A engine tests pass, 0 TS errors).

- [ ] **Step 5: Commit**

```bash
git add src/engine/ tests/engine/tools/phase2a-tools.test.ts
git commit -m "feat(engine): integrate CanvasPlanes, Fill tool, PostProcessing, Sun/Moon lighting, and Bookmarks in GuratEngine"
```

---

### Task 7: Minimalist Wave 2A Studio UI Components (Canvases Rail, Nested Layers, Sun Trackball, Lens `mm` & Bookmarks Filmstrip)

**Files:**
- Create: `src/ui/components/CanvasesRail.tsx`
- Create: `src/ui/components/SunTrackball.tsx`
- Create: `src/ui/components/FocalLengthPill.tsx`
- Create: `src/ui/components/BookmarksBar.tsx`
- Modify: `src/ui/store/useGuratStore.ts`
- Modify: `src/ui/components/TopBar.tsx`
- Modify: `src/ui/components/StageDrawer.tsx`
- Modify: `src/ui/components/BottomContextDock.tsx`
- Modify: `src/ui/components/ColorMaterialPopover.tsx`
- Test: `tests/ui/phase2a-hud.test.tsx`

**Interfaces:**
- Consumes: `useGuratStore`, `EngineSnapshot` from Task 6; all Wave 2A methods on `GuratEngine`
- Produces:
  - `CanvasesRail.tsx`: collapsible left thumbnail rail (`canvasesRailOpen`), `+ New Canvas` popover (`View Plane`, `Parallel +Front`, `Parallel +Back`, `Wall 90°`, `Portal Frame`), nested floating `Layers` popover beside active canvas (visibility, lock, opacity slider, `Ref` ghost toggle, reorder, add/delete layer, `Transform Canvas` & `Delete Canvas`).
  - `SunTrackball.tsx`: interactive spherical drag pad displaying live `az° / el°` degrees + `Sun` / `Moon` mood pills.
  - `FocalLengthPill.tsx`: minimal top-center pill (`35mm`) with click popover presets (`24mm`, `35mm`, `50mm`, `85mm`, `120mm`) and horizontal drag scrub.
  - `BookmarksBar.tsx`: collapsible bottom filmstrip showing saved camera thumbnails, 1-tap Shutter (`Capture View`), Play (`▷`) / Pause, `0.5x | 1x | 2x` speed pills, `1/N` badge, prev/next, update & delete controls.
  - Updated `TopBar` (`Fill` tool button + `Context Fade` toggle + `FocalLengthPill`), `StageDrawer` (Group opacity + `Ref` ghost toggle; upgraded `Back` tab with `SunTrackball`, `Ground Shadow`, `Toon Shading`, `Selective Bloom` + strength, `Paper Grain` + intensity), `BottomContextDock` (`Canvas Plane` & `Portal Frame` quick buttons + Canvas/Fill selection support), and `ColorMaterialPopover` (1-tap **Cloud White / Match BG** matte swatch).

- [ ] **Step 1: Write failing tests in `tests/ui/phase2a-hud.test.tsx`**

Tests verifying:
- `CanvasesRail`: collapsed by default behind `Canvases` toggle pill; expands to show canvas cards, `+ Portal Frame` triggers `engine.createPortalFrame()`, and clicking a canvas opens nested `Layers` popover with `Ref` ghost toggle (`toggleCanvasLayerReference`).
- `SunTrackball` & `StageDrawer`: displays numeric degrees (`45° / 60°`), toggles `Sun`/`Moon`, toggles `Toon Shading`, `Selective Bloom`, and `Paper Grain`, and still hides `Resource` tab.
- `FocalLengthPill`: displays `35mm` and clicking `85mm` calls `engine.setFocalLengthMm(85)`.
- `BookmarksBar`: Shutter calls `engine.captureBookmark()`, Play calls `engine.playBookmarks()`, speed pill calls `engine.setBookmarkSpeed(2)`, clicking thumbnail calls `engine.flyToBookmark(id)`.
- `TopBar`: clicking `Fill` calls `engine.setTool('fill')`; clicking `Context Fade` calls `engine.setContextFade(true)`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/phase2a-hud.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement all 4 new UI components and update existing HUD components**

Maintain consistent Neutral Light Studio / Dark Studio `studio-*` frosted-glass tokens, `>= 40px` touch hit targets, clean responsive wrapping, and `strokeStart` popover dismissal.

- [ ] **Step 4: Run full test suite & typecheck**

Run: `npx vitest run && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/ tests/ui/phase2a-hud.test.tsx
git commit -m "feat(ui): add CanvasesRail, SunTrackball, FocalLengthPill, BookmarksBar, and Fill/Atmosphere HUD"
```

---

### Task 8: `App.tsx` Wiring, Shortcuts, Full Verification & Production Build

**Files:**
- Modify: `src/App.tsx`
- Modify: `tests/ui/gallery-and-export.test.tsx`

**Interfaces:**
- Consumes: `CanvasesRail`, `BookmarksBar`, `FocalLengthPill` from Task 7; `GuratEngine` & `ProjectStore` from Tasks 1–6
- Produces: Complete runnable Gurat Phase 2 (Wave 2A) studio application with `F` shortcut for Fill tool, `C` shortcut for Context Fade, seamless v1→v2 local IndexedDB restoration, and clean production build.

- [ ] **Step 1: Write failing integration tests in `tests/ui/gallery-and-export.test.tsx`**

Verify pressing `F` switches tool to `'fill'`, pressing `C` toggles `Context Fade`, and startup cleanly restores an existing `schemaVersion: 1` project from IndexedDB without error.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/gallery-and-export.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Wire `CanvasesRail`, `BookmarksBar`, and Wave 2A shortcuts in `src/App.tsx`**

- [ ] **Step 4: Run full verification suite**

Run: `npx vitest run && npx tsc --noEmit && npm run build`
Expected: All test suites PASS (0 warnings), 0 TS errors, clean Vite production build.

- [ ] **Step 5: Commit**

```bash
git add src/App.tsx tests/ui/gallery-and-export.test.tsx
git commit -m "feat(app): wire Phase 2 Wave 2A studio HUD, shortcuts, and verify production build"
```
