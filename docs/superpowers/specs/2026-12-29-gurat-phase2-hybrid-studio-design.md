# Gurat Phase 2 (Hybrid Feather 3D + Mental Canvas Studio) Design Document

**Date:** 2026-12-29  
**Project Workspace:** `E:\BIGprojek\gurat`  
**Status:** Ready for User Approval (Builder Check Completed)  
**Builds On:** [Phase 1 Core Studio Design](2026-12-29-gurat-3d-sketching-design.md) (merged to `main` at `600341b`, live at `https://gurat.pages.dev/`)

---

## 1. Intent & Why

Phase 1 delivered Gurat's core Three.js 3D sketching foundation (parametric 3D brush engine, BVH 3D Guides, universal input, local-first IndexedDB/`.gurat`, PNG/GLB export).

Inspecting 8 real artist timelapse videos—7 **Feather 3D** dioramas (architectural corner buildings, night-lit Korean shops, Buenos Aires newsstand, hinged radio box diorama, cozy kitchen) and 1 **Mental Canvas Draw** spatial illustration (`@GREGCICLE` Greg Edwards)—revealed the exact creative tools that elevate Gurat from a basic 3D sketchbook into a magical storytelling & diorama studio:

1. **Hybrid 2.5D Multi-Plane `Canvases` + Shadow-Box Portal Framing (Mental Canvas Draw):** Artists can arrange flat transparent 2D planes at staggered 3D depths (each holding internal 2D layers and opaque white matte/cloud cutouts) and frame a scene behind a cutout **Shadow-Box Portal**, letting viewers pinch-zoom straight *through* a framed 2D sketch into a parallax 3D world.
2. **Atmosphere, Lighting & Stylized Shading (Feather):** Interactive spherical **Sun/Moon Trackball** (`az° / el°`), crisp **Ground Shadows**, 1-click **Toon Shading**, **Selective Emissive Bloom** (glowing windows, neon signs, traffic lights), **Paper Grain** sketchbook texture, **Context Fade / `Ref` Ghosting**, and (in Wave 2B) **Placeable 3D Lights** & **Depth-of-Field**.
3. **Unified Camera Bookmarks Filmstrip, Focal Length (`mm`) & Flythrough Sequencer (Mental Canvas + Feather):** One minimal, discoverable bottom filmstrip with **1-tap Shutter snapshots**, saved view thumbnails, **Lens `mm` readout (`33mm`/`41mm`)**, and **Play (`▷`)** smooth eased 3D flythroughs (`0.5x | 1x | 2x`) with optional dusk-to-day lighting transitions.
4. **Expressive Sculpting & Kinetic Kitbashing (Feather — Wave 2B):** **3D Liquify** (*Push / Pinch / Comb*), **Hinged Pivots** (opening/closing hinged diorama lids & walls, keyframeable per bookmark), **RGB X/Y/Z D-Pad**, **One-Tap Flip/Mirror**, **Kitbash Copy-Stamp** with curve-count toast (`29 curves copied`), and **Sequence Video Export**.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Seamless Phase 1 Backward Compatibility:** Every existing `schemaVersion: 1` `.gurat` file and IndexedDB project opens cleanly and auto-upgrades in memory to `schemaVersion: 2` with zero data loss; all 131 Phase 1 tests continue passing.
- **Wave 2A (Immediate Build Target — Hybrid 2.5D Canvases, Atmosphere & Bookmarks):**
  1. **Hybrid 2.5D `Canvas Planes`** with nested 2D `Layers` (visibility, lock, opacity, `Ref` ghost toggle, reorder), owning strokes & fills drawn on them so transforming a Canvas moves all its artwork rigidly in 3D space—coexisting cleanly alongside reusable Feather **3D Guides**.
  2. **Opaque Vector Matte Fill Tool (`fill`)** (closed-loop freehand/lasso polygon fill in all 4 material modes & 5 patterns, ideal for architectural walls, flat roofs, and Mental Canvas opaque white occlusion clouds) + **1-Click Shadow-Box Portal Frame** generator.
  3. **Atmosphere & Stylized Rendering:** Interactive **Spherical Sun/Light Trackball** (`az° / el°`) + **Sun/Moon** mood switch + crisp **Ground Shadow** + **Toon Shading** (compatible with all 18 brushes, 5 GLSL patterns, and fill polygons) + **Selective Emissive Bloom** + **Screen-Space Paper Grain**.
  4. **Context Fade & Layer/Group Opacity:** Per-group and per-canvas-layer opacity slider, 1-click **`Ref` Ghost** (dimmed locked underdrawing), and **Context Fade** toggle (fades inactive groups/canvases while painting fine details).
  5. **Unified Camera Bookmarks Filmstrip, Lens `mm` & Sequence Flythrough:** Floating focal-length lens pill (`18mm–120mm`), bottom visual thumbnail filmstrip, 1-tap Shutter snapshot, Play (`▷`) / Pause, speed (`0.5x | 1x | 2x`), shot counter (`1/N`), smooth eased camera + lens + lighting-mood interpolation, and interior-safe near clipping for flying through portals & doorways.
  6. **Phase 1 Gizmo Hardening:** Fix the parked `TransformControls` `window blur` / `pointercancel` / mid-drag mode-switch & disable desync in `GuratEngine.ts`.
- **Wave 2B (Next Build Wave — Designed in Full Schema & Extension Seams Now):**
  1. **3D Liquify (`Push`, `Pinch`, `Comb`)** on `Transform | Liquify` segmented bar, deforming `StrokePoint[]` and `FillPolygon` contours in 3D with radius/strength falloff and atomic Undo.
  2. **Placeable 3D Point & Spot/Area Lights (`Lighting` Popover):** Movable practical lights (warm streetlamps, glowing interior pools) with color, intensity, radius, and ground light falloff.
  3. **Hinged Pivots (`Hinge` on Canvas Planes & Groups):** 3D hinge line (pivot + axis) with interactive open/close angle control and per-Bookmark animated hinge angles (e.g., opening a radio box lid during playback).
  4. **Enhanced Selection Ergonomics:** Switchable **RGB X/Y/Z Directional D-Pad** & circular rotation dial, one-tap **Flip X / Flip Y** quick pills, **Kitbash Copy-Stamp** with `N curves copied` toast.
  5. **Depth-of-Field (`BokehPass`) & Sequence Video Export** (WebM/MP4 via `MediaRecorder` / GIF capture of Bookmark flythroughs).

### Non-Goals
- No raster/bitmap 2D pixel layers (`OffscreenCanvas` bitmap textures per plane); all 2.5D Canvas artwork stays vector/parametric so infinite pinch-zoom into shadow-box portals remains razor-sharp and GPU VRAM stays low.
- No backend, user login, or cloud hosting of `.gurat` files (remains 100% client-only, local-first).
- No general-purpose keyframe timeline editor for arbitrary bone/skeletal rigging—animation in Phase 2 is intentionally focused on **Camera Bookmarks** (interpolating camera, lens, lighting mood, and in Wave 2B hinge angles).

### Anti-Goals (Failure Conditions)
- **Blurry or pixelated 2.5D planes** when pinch-zooming inside a Shadow-Box Portal.
- **Z-fighting flicker** between stacked fills, ink outlines, and white occlusion clouds on the same `Canvas Plane`.
- **Washed-out white studio backgrounds** when Selective Bloom is enabled (only emissive `glow` strokes/fills/lights should bloom, never the bright white studio paper!).
- **Heavy frame-rate drops** when post-processing is turned off (when Bloom, Paper Grain, and DoF are all OFF, the renderer must bypass `EffectComposer` and render directly to screen at full native speed).
- **Breaking Feather's reusable 3D Guide stencil workflow** (moving a `3D Guide` must still leave existing strokes in place, whereas moving a `Canvas Plane` moves its owned strokes/fills).
- **UI clutter:** Adding Canvases, Bookmarks, Trackball, and Fill tools must preserve Feather's >85–90% open-canvas minimalist studio aesthetic via compact collapsible rails and popovers.

---

## 3. Constraints

- **Client-only browser runtime:** WebGL2 via Three.js (`three@^0.188.0`, `three-mesh-bvh@^0.10.1`), zero external runtime CDN dependencies, zero backend.
- **Backward-compatible storage:** `GuratSerializer` must accept both `schemaVersion: 1` and `schemaVersion: 2`, outputting `schemaVersion: 2` cleanly with 4-decimal numeric rounding.
- **Zero-overhead post-processing bypass:** Direct `renderer.render(scene, camera)` whenever all post-processing effects (`bloomEnabled`, `paperGrainEnabled`, `dofEnabled`) are `false`; `EffectComposer` activates lazily only when at least one pass is enabled.
- **Performance envelope:** Maintain 60fps interactive drawing and smooth 60fps bookmark flythroughs on mid-range laptops and tablets with 12+ Canvas Planes, 100+ Fill Polygons, and 1,000+ strokes.
- **Universal input parity:** All new tools (Fill, Canvas Plane selection/transform, Sun Trackball, Bookmark tap-to-fly, and pinch-zoom-through-portal) work smoothly with Mouse, Trackpad, Stylus, and Multi-Touch (`>= 40px` touch targets).

---

## 4. Architectural Approaches Considered

### Approach 1 (Selected): Unified Parametric Engine (`Canvas Planes` + Vector Matte Fill alongside `3D Guides`) + Native Three.js Post-Processing
- **2.5D `Canvas Planes`** are parametric 3D container nodes owning nested 2D `Layers`, strokes, and triangulated vector `FillPolygons`, coexisting alongside Feather's reusable **`3D Guides`**.
- **Toon Shading** is injected directly into `StrokeMaterialFactory` (and shared by `FillPolygon` materials) so it works uniformly across all 18 brushes and 5 procedural patterns.
- **Selective Bloom** and **Paper Grain** run on a lazy Three.js `EffectComposer` pipeline (bypassed when off), with HDR luminance output (`> 1.0`) restricted to `glow` mode materials so white studio backgrounds stay crisp.
- **Unified Camera Bookmarks & Sequence** merges Mental Canvas's visual thumbnail filmstrip + shutter button with Feather's sequence speed/transport/lighting-transition playback.
- **Why chosen:** Razor-sharp at infinite zoom inside shadow-box portals, tiny `.gurat` files, low VRAM usage on tablets/laptops, native `.glb` export, full post-draw restyling, and direct compatibility with Wave 2B's *3D Liquify* and *Hinged Pivots*.
- **Trade-off:** Uses closed-loop vector Lasso/Freehand Fill rather than raster pixel flood-fill.

### Approach 2 (Rejected): Hybrid Raster-Texture `Canvas Planes` (`OffscreenCanvas` 2D Bitmap per Plane)
- Each `Canvas Plane` owns per-layer `2048×2048` bitmap textures mapped onto 3D quads.
- **Why rejected:** 12 Canvases × 3 Layers consumes >500 MB VRAM (crashing tablets), breaks sharpness when pinch-zooming through shadow-box portals, bloats `.gurat` files to tens of MB, and is incompatible with 3D Liquify and post-draw brush restyling.

### Approach 3 (Rejected): Merge All `3D Guides` into `Canvas Planes` (Single Concept)
- Removes reusable stencils by binding every stroke to whichever plane/primitive it was drawn on.
- **Why rejected:** Breaks Feather's core reusable stencil workflow (repositioning one sphere/cylinder/plane repeatedly to build a character or prop without dragging prior strokes along).

---

## 5. Detailed System Design

### 5.1 Backward-Compatible `.gurat` Schema v2 (`src/engine/core/types.ts` & `src/storage/GuratSerializer.ts`)

- `schemaVersion: 2` (serializer accepts `schemaVersion === 1 || schemaVersion === 2`; v1 projects hydrate with `canvases: []`, `fills: []`, `bookmarks: []`, `lights: []`, `group.opacity: 1`, `group.isReference: false`, and Phase 2 environment defaults).
- **New / Extended Canonical Types:**
  ```ts
  export interface HingeConfig {
    enabled: boolean;
    pivot: Vec3;       // Local pivot point on canvas/group
    axis: Vec3;        // Unit hinge axis (e.g. [1, 0, 0] for horizontal lid)
    angle: number;     // Current opening angle in radians
  }

  export interface CanvasLayerData {
    id: string;
    name: string;
    visible: boolean;
    locked: boolean;
    opacity: number;       // 0..1
    isReference: boolean;  // Ref ghosting mode (~25% tinted, locked)
  }

  export interface CanvasPlaneData {
    id: string;
    name: string;
    visible: boolean;
    locked: boolean;
    position: Vec3;
    rotation: Vec3;        // Euler XYZ radians
    scale: Vec3;
    width: number;         // Visual guide frame width (drawing can extend beyond if unlocked)
    height: number;        // Visual guide frame height
    clipToBounds: boolean; // Optional bounds clamp
    isPortalFrame?: boolean;
    hinge?: HingeConfig;   // Reserved/active in Wave 2B
    layers: CanvasLayerData[];
    activeLayerId: string;
  }

  export interface FillPolygonData {
    id: string;
    groupId: string;
    guideId: string | null;
    canvasId: string | null;       // Non-null when owned by a CanvasPlane
    canvasLayerId: string | null;
    planeOrigin: Vec3;             // Local plane origin (or [0,0,0] when canvas-owned)
    planeNormal: Vec3;             // Plane normal
    planeTangent: Vec3;            // Plane local X axis for 2D triangulation
    contour: Array<[number, number]>;        // Outer closed 2D loop in plane coordinates
    holes?: Array<Array<[number, number]>>;  // Optional cutout holes (e.g., Shadow-Box Portal Frame!)
    material: StrokeMaterialConfig;
  }

  export interface CameraBookmark {
    id: string;
    name: string;
    camera: CameraState;               // Canonical fov (focalLengthMm derived via 12 / tan(fovRad / 2))
    thumbnailDataUrl: string | null;
    transitionMs: number;              // Default 1200ms eased flythrough
    environmentOverride?: Partial<Pick<EnvironmentConfig,
      'backgroundColor' | 'lightAzimuth' | 'lightElevation' | 'sunMode' | 'toonShading' | 'bloomEnabled'
    >>;
    hingeAngles?: Record<string, number>; // Wave 2B: canvasId/groupId -> angle
  }

  // Wave 2B schema seam (preserved cleanly in v2)
  export interface SceneLightData {
    id: string;
    name: string;
    kind: 'point' | 'spot';
    visible: boolean;
    position: Vec3;
    target?: Vec3;
    color: string;
    intensity: number;
    distance: number;
    castGroundPool: boolean;
  }
  ```
- **Extensions to Existing Types:**
  - `StrokeData`: adds optional `canvasId?: string | null` and `canvasLayerId?: string | null` (when `canvasId` is non-null, `points` are stored in **canvas-local coordinates** so transforming the `CanvasPlane` moves all strokes rigidly with zero precision drift!).
  - `GroupData`: adds `opacity: number` (default `1`) and `isReference: boolean` (default `false`).
  - `EnvironmentConfig`: adds `sunMode: 'sun' | 'moon'` (default `'sun'`), `toonShading: boolean` (default `false`), `bloomEnabled: boolean` (default `false`), `bloomStrength: number` (default `0.65`), `paperGrainEnabled: boolean` (default `false`), `paperGrainIntensity: number` (default `0.18`), `contextFadeEnabled: boolean` (default `false`), plus Wave 2B fields `dofEnabled: boolean`, `dofFocus: number`, `dofAperture: number`. (`camera.fov` remains the single canonical source of truth for focal length; UI derives `focalLengthMm` directly from `camera.fov`.)
  - `ToolId`: extends to `'draw' | 'shape' | 'fill' | 'erase' | 'vacuum' | 'select' | 'liquify'` (`'liquify'` wired in Wave 2B).

### 5.2 Hybrid 2.5D Multi-Plane `Canvases` & Nested `Layers` (`src/engine/canvases/`)

1. **Coexistence with Feather `3D Guides` (Clear Mental Model):**
   - **Active Drawing Surface Rule:** At any moment, the user draws on either an active **Canvas Plane** (`activeCanvasId !== null`), an active **3D Guide** (`activeGuideId !== null`), or the default **Ground/View Plane** (activating a Canvas Plane deactivates any active 3D Guide and vice versa, so there is never ambiguity about where strokes land).
   - **Canvas Plane Creation:**
     - **New Canvas Plane (View-Aligned):** Spawns a fresh translucent framed plane facing the camera at the current orbit target depth (or offset slightly forward/backward from the active canvas via a quick depth nudge slider).
     - **Parallel Depth Plane (+Front / +Back):** Spawns a plane parallel to the active canvas shifted by `±1.0` units along its normal—making multi-plane parallax stacks (foreground foliage → gate → dome → clouds → distant citadel) effortless!
     - **Perpendicular Wall Plane (90°):** Spawns a plane perpendicular to the ground or active canvas—making architectural L-corners & boxes (Pins 1, 2, 4) instant!
     - **1-Click Shadow-Box Portal Frame:** Spawns a foreground Canvas Plane containing an editable `FillPolygonData` outer matte border with a centered rectangular window cutout (`holes: [windowRect]`) matched to the studio background color, plus a crisp hand-drawn-style inner border stroke so users can immediately start painting deeper planes behind it and pinch-zoom right through the window!
2. **Canvas-Local Coordinate Space, Lifecycle & Selection Rules:**
   - Each `CanvasPlane` owns a Three.js `THREE.Group` positioned/rotated/scaled by `CanvasPlaneData`.
   - Strokes and `FillPolygon`s belonging to that canvas are children of that `THREE.Group`, with `points` / `contour` stored in canvas-local coordinates. Moving, rotating, or scaling a `CanvasPlane` (via Transform Joystick, 3D Gizmo, or Wave 2B Hinge) instantaneously transforms all child strokes & fills without regenerating any vertex buffers!
   - **Cascade Delete (User Decision):** Deleting a `CanvasPlane` (or a `CanvasLayer`) cascade-deletes all owned strokes & fills inside it as a single atomic Undoable `EngineCommand`, consistent with Feather Group deletion & Mental Canvas.
   - **Bounds Clamping (`clipToBounds`):** When `clipToBounds === true`, stroke and fill points are clamped cleanly to `[±width/2, ±height/2]` at draw time (zero WebGL clipping-plane overhead and clean `.glb` export).
   - **Viewport Selection Priority:** Selecting a `CanvasPlane` works both from the `Canvases` rail (including a dedicated *Transform Canvas* action) and in the viewport, where `Select` hit-testing prioritizes **strokes → fills → canvas frame border / empty canvas body → 3D guides**, so artwork atop filled planes is always selectable.
   - **Coordinate-Space Rules (`Live Mirror`, `Transform`, `Copy/Paste`):**
     - **Live Mirror:** When drawing/filling on a `CanvasPlane` with `Live Mirror` ON, geometry reflects across the world `MirrorPlaneConfig`; if the reflected points lie coplanar on the same canvas (within `1e-3`), the twin stays on that canvas, otherwise it commits cleanly in world space (`canvasId: null`).
     - **Mixed-Space Transforms:** When transforming a multi-selection spanning world space and canvas-owned strokes/fills, transform deltas convert into each canvas's local space (keeping strokes bound to their canvas for in-plane edits; if a canvas-owned `FillPolygon` is rotated off its canvas plane, detach it cleanly to world space).
     - **Copy/Paste:** Pasting keeps source `canvasId`/`canvasLayerId` if that canvas/layer is currently active & editable; otherwise pastes onto the active drawing surface (active `CanvasPlane` or world space).
   - **Layer Stacking:** Within a `CanvasPlane`, each `CanvasLayerData` index `i` applies a deterministic normal offset `z = i * 0.002` (with fill polygons at `z - 0.0006` and strokes at `z`, plus `polygonOffset` on fills) so linework always sits crisply atop fills and upper layers cleanly occlude lower layers from both front and back without z-fighting!
   - **Opaque Matte Occlusion:** Because opaque fills (`opacity = 1`, `depthWrite = true`) write to the WebGL depth buffer, painting an opaque white cloud ribbon on Canvas #3 automatically slices cleanly in front of domes on Canvas #5 during camera orbits and flythroughs (exact Pin 8 effect!).
3. **Orthogonal Group × Canvas Rules, Context Fade & `Ref` Ghosting:**
   - **Strict Intersection & Multiplication:** `visible = groupVisible && canvasVisible && layerVisible`; `editable = groupEditable && canvasUnlocked && layerUnlocked && !group.isReference && !layer.isReference`; `effectiveOpacity = strokeOpacity * groupOpacity * layerOpacity`.
   - **`Ref` Ghost Mode (Non-Destructive Override):** 1-click toggle on any Group or Canvas Layer overrides effective opacity to `0.25`, blocks edits (`editable = false`), and applies a subtle cool-blue/muted tint—**preserving** the underlying `opacity` and `locked` flags so toggling `Ref` OFF restores exact prior state.
   - **Context Fade Toggle:** 1-click global studio button that temporarily multiplies opacity of *non-active* artwork by `0.22` (when `activeCanvasId !== null`, active = `canvasId === activeCanvasId`; otherwise active = `groupId === activeGroupId`).
   - **Exports & Bookmark Thumbnails:** Temporary `Context Fade` dimming is always **excluded** from PNG/JPG/GLB exports and Bookmark thumbnails (rendering full intended artwork opacity), whereas explicit user `opacity` and `visible` states are respected.

### 5.3 Opaque Vector Matte Fill & Portal Cutout Engine (`src/engine/fills/`)

- **`FillGeometryBuilder.ts`:**
  - Converts `FillPolygonData` (`contour` + optional `holes`) into an indexed `THREE.BufferGeometry` using `THREE.ShapeUtils.triangulateShape(contour, holes)` in the plane's local `(tangent, bitangent, normal)` orthonormal frame, with clean planar UVs (so procedural patterns like `dot`, `line`, `cross`, `terrazzo`, `stippled` tile cleanly across roofs, walls, and clouds!) and outward normals.
  - Handles self-touching / duplicate / collinear vertices defensively (deduplicating consecutive vertices within `1e-4`, rejecting `< 3` unique vertices cleanly, ensuring consistent CCW outer winding & CW hole winding).
- **Interactive `Fill` Tool (`ToolId = 'fill'`):**
  - Dragging sketches a smooth stabilized closed-loop contour snapped to the active `CanvasPlane`, planar `3D Guide`, or default plane—and when a **non-planar `3D Guide`** (Sphere, Cylinder, Cone, Torus, curved Extruded sheet) is active, projects onto the **tangent plane at the starting pointer-down hit**—showing a live translucent preview polygon + dashed closing line back to the start point.
  - On release, commits a `FillPolygonData` via `CommandHistory` (respecting **Live Mirror** when ON, **Group/Canvas Layer** ownership, **Post-Draw Restyle** for color/opacity/material mode/pattern, **Select/Transform/Copy/Delete**, and **GLB Export**!).
  - **Erase & Vacuum Behavior on Fills (User Decision):** Centerline **Erase** ignores `FillPolygon`s (protecting walls, roofs, and white occlusion clouds while artists erase ink linework drawn on top); **Vacuum** (whole-object sweep) and **Select → Delete** delete hit `FillPolygon`s cleanly.
  - **Quick Matte White Swatch:** One-tap "Match Background / Cloud White" swatch in `ColorMaterialPopover` makes painting Mental Canvas occlusion clouds & matte cutouts instantaneous.

### 5.4 Atmosphere, Sun Trackball, Toon Shading, Selective Bloom & Paper Grain (`src/engine/rendering/`)

1. **Interactive Spherical Sun/Light Trackball (UI + Engine):**
   - Replaces raw azimuth/elevation sliders with a compact, tactile draggable **Sun Sphere** displaying live numeric degrees (`az° / el°`, e.g. `103° 54°`) and a glowing sun dot moving across the sphere surface.
   - **Sun / Moon Mood Toggle:**
     - `sun`: warm key light (`#fff9f0`, intensity `1.15`), bright hemisphere sky/ground fill, clean daylight shadows.
     - `moon`: cool moonlight directional key (`#b8d0ff`, intensity `0.65`), deep cool-indigo ambient fill (`#1c2541`), heightened emissive contrast for atmospheric night dioramas (Pins 2/6 & 3).
   - **Crisp Ground Shadow Toggle:** Toggles a clean shadow-catching ground plane (`ShadowMaterial` tuned to background lightness—soft sky-blue tint on daylight/sky backgrounds, deep slate on dark backgrounds) receiving crisp shadows from both strokes and fill polygons.
2. **Toon Shading (Integrated into `StrokeMaterialFactory`):**
   - Adds a global `uToonEnabled` uniform (`0.0` or `1.0`) shared across all `shaded`/`cutout` stroke & fill materials via `onBeforeCompile`.
   - Injects a crisp 3-step cel-shading ramp (`shadow` / `midtone` / `lit` with subtle anti-aliased transitions) into Three.js's `#include <lights_fragment_end>` / direct diffuse output—so toggling **Toon Shading** updates every stroke and fill polygon in the scene instantly in 1 frame with zero shader recompilation or material recreation!
3. **Lazy Post-Processing Pipeline (`PostProcessingPipeline.ts`):**
   - **Zero-Overhead Bypass:** When `!bloomEnabled && !paperGrainEnabled && !dofEnabled`, skips all post-processing passes completely and calls `renderer.render(scene, camera)` directly!
   - **Two-Pass Glow-Mask Selective Bloom (Any Color Blooms, Zero White-Paper Washout):**
     - Rather than single-pass luminance thresholding (which fails to bloom saturated red `#ff0000` or blue `#0000ff` glow strokes without blowing out white backgrounds), renders a **half-resolution glow mask pass** where non-glow meshes render with a shared black depth-occluder `MeshBasicMaterial({ color: 0x000000 })` (preserving exact 3D occlusion behind walls/clouds!) and `mode === 'glow'` meshes render in full vivid RGB, blurs ONLY that glow target via `UnrealBloomPass` (`threshold = 0.0`), and composites it additively onto the main scene pass.
     - Result: deep red traffic lights, blue neon signs, and warm yellow windows all radiate lush soft bloom halos even on a pure `#ffffff` Paper White canvas with zero background washout and zero tone-mapping distortion on `shadeless` strokes!
   - **Screen-Space Paper Grain Pass:** Lightweight procedural matte paper fiber shader (`uGrainIntensity`) composited cleanly at the final pass so crisp vector lines gain a warm hand-drawn sketchbook feel (Pin 7).
   - **Export Integration:** `exportCanvasToImage` renders through `PostProcessingPipeline` when active (suppressing opaque background & grain when `transparentBackground === true` while preserving additive glow halos cleanly).

### 5.5 Unified Camera Bookmarks Filmstrip, Lens `mm` & Sequence Flythrough (`src/engine/camera/`)

1. **Focal Length (`mm`) Control (`camera.fov` Single Source of Truth):**
   - Top-center minimal floating pill showing equivalent 35mm focal length (click/drag or presets `24mm Wide | 35mm Classic | 50mm Normal | 85mm Telephoto | 120mm Ortho-like`).
   - `CameraState.fov` is the **single canonical stored value**; UI derives `focalLengthMm = 12 / Math.tan(fovRad / 2)` and writes back `fov = 2 * Math.atan(12 / focalLengthMm) * (180 / Math.PI)`.
   - Lower `CameraRig` `MIN_FOV` from `15°` to `10°` so `120mm` (`11.42°`) works smoothly; existing v1 projects keep their exact saved `45°` (`~29mm`) framing on load while brand-new v2 projects default to `37.85°` (`35mm`).
   - **Interior-Safe Near Plane:** `CameraRig.update()` dynamically adapts `camera.near = Math.max(0.015, Math.min(0.1, distance * 0.008))` so pinching through a Shadow-Box Portal Frame (Pin 8) or flying through a kitchen doorway (Pin 7) stays artifact-free without near-plane wall clipping.
2. **Camera Bookmarks & Sequence Controller (`BookmarkSequencer.ts`):**
   - Stores ordered `CameraBookmark[]` in the project.
   - **1-Tap Shutter Capture:** Captures current `CameraState` (including `fov`), optional current lighting mood (`backgroundColor`, `lightAzimuth`, `lightElevation`, `sunMode`, `toonShading`, `bloomEnabled`), and a crisp `160px`-wide overlay-free thumbnail.
   - **Smooth Eased Flythrough (`flyToBookmark` & `playSequence`):**
     - Uses smooth `cubicInOut` easing (and shortest-angle azimuth wrap!) interpolating camera target, spherical orbit, zoom distance, `fov`, and (when bookmarks differ in lighting mood) smoothly blending background color & sun angles (enabling Pin 2/6's dusk-to-day sweep!).
     - **Transient Preview Lighting (Zero Auto-Save Storms):** Bookmark playback and jumping apply `environmentOverride` as a transient render override without pushing Undo entries or firing 60Hz `mutated` / IndexedDB auto-saves; editing environment controls or clicking *Apply Lighting* commits explicitly.
     - **Modeless Interruption:** Any pointer/wheel/touch camera gesture on the canvas immediately pauses/cancels the flythrough and hands seamless control back to the user (zero locked viewer mode!).
   - **Playback Controls:** `Play (▷) / Pause`, speed pills (`0.5x | 1x | 2x`), prev/next shot (`<` `>`), shot badge (`1/5`), drag-reorder/update/delete per bookmark, and collapsible filmstrip toggle so the canvas stays >90% open while sketching.

### 5.6 Minimalist UI Evolution (Preserving >85–90% Open Canvas)

```text
+-----------------------------------------------------------------------------+
| [ = Gurat | Untitled ]        [ 35mm ]    [Draw|Fill|Erase|Sel|Mir|Fade|Stg]|
|                                                                             |
| +-----+ +-------+                                                +--------+ |
| |Cnv 1| |Layers |                                                | Stage  | |
| |Cnv 2| | L2 👁 |                                                | Groups | |
| |[+ ] | | L1 👁 |                 3D Viewport                    |  Back  | |
| +-----+ +-------+                                                | (Sun   | |
| |Brush|                         [ Active Canvas /                | Sphere | |
| |Size |                           3D Guide ]                     | Toon   | |
| |Opac |                                                          | Bloom) | |
| |Color|                                                          +--------+ |
| |Undo |                                                                     |
| +-----+                                                                     |
|            [ 3D Guide | Canvas Plane | Portal Frame | Isolate ]             |
|         [ [Thumb 1] [Thumb 2] [Thumb 3] | (Shutter) | ▷ 1x | 1/3 ]         |
+-----------------------------------------------------------------------------+
```

- **Collapsible `Canvases` Rail (Mental Canvas UX):** Tucked cleanly on the left edge (expandable via a compact `Canvases` pill button when the user creates or toggles Canvas Planes—stays collapsed/hidden on pure 3D Guide sketches so Phase 1's ultra-clean single-rail look is untouched until needed!). Clicking a canvas thumbnail expands its compact nested `Layers` strip right beside it.
- **Top-Center Lens Pill (`35mm`):** Subtle translucent capsule; drag horizontally or click to pick focal length.
- **Stage `Back` (Environment & Lighting) Tab:** Upgraded with the interactive **Sun/Moon Trackball**, `Ground Shadow`, `Toon Shading`, `Selective Bloom`, and `Paper Grain` toggles.
- **Collapsible Bottom `Bookmarks` Strip:** Compact toggle pill (`Bookmarks 0`) tucked cleanly next to/below the Context Dock; expands into the visual thumbnail filmstrip + Shutter + `▷` Play bar whenever bookmarks exist or the user opens it.

### 5.7 Wave 2B Scope (Built Immediately After Wave 2A)

1. **3D Liquify (`src/engine/tools/LiquifyMath.ts`):** `Transform | Liquify` segmented toggle in `BottomContextDock`; `Push`, `Pinch`, and `Comb` brushes with adjustable radius & strength deforming selected strokes' `StrokePoint[]` and fill `contour` points directly in 3D space, previewed live and committed as one atomic Undo command.
2. **Placeable 3D Point & Spot Lights (`src/engine/rendering/LightManager.ts`):** Top-right/Stage `Lighting` sub-section to add/select/recolor/adjust practical 3D lights (warm streetlamps, glowing interior windows) casting local illumination & optional soft radial ground light pools in night scenes.
3. **Hinged Pivots (`HingeConfig`):** Set a 3D hinge edge (Left/Right/Top/Bottom edge preset or custom axis) on any `CanvasPlane` or `Group`, drag the open/close angle slider (0°–180°), and store per-Bookmark hinge angles so flythrough playback animates opening/closing lids & folding walls!
4. **Feather Selection Quick-Actions & RGB D-Pad:** One-tap `Flip X` / `Flip Y` / `Duplicate` (`N curves copied` toast) pills + switchable **RGB X/Y/Z D-Pad** / circular rotation dial on `BottomContextDock`.
5. **Depth-of-Field (`BokehPass`) & Sequence Video Export:** Focus-distance/aperture sliders in `Back` tab + `ExportModal` **Record Sequence (WebM)** capturing smooth automated Bookmark playback directly from the WebGL canvas.

---

## 6. Decisions Made by Designer (Defaults User Can Override)

1. **Canvas Plane Rail Visibility by Default:** Collapsed behind a compact `Canvases` pill until the user creates their first Canvas Plane or opens it—so pure 3D Guide sketching keeps the spotless Phase 1 minimalist screen.
2. **Bookmark Filmstrip Visibility by Default:** Compact toggle chip (`Bookmarks`) until opened or until the first bookmark is captured, preventing bottom-screen crowding on smaller laptops/tablets.
3. **Portal Frame Default Cutout:** 1-click **Shadow-Box Portal Frame** spawns a square `3.2 × 3.2` outer matte frame with a `2.0 × 2.0` centered window cutout (`holes`) matched to the current background color, placed `1.5` units in front of the orbit target—editable like any other Canvas Plane/Fill.
4. **Bookmark Lighting Interpolation:** Capturing a bookmark optionally snapshots the active lighting mood (`sunMode`, `backgroundColor`, `lightAzimuth`, `lightElevation`, `toonShading`, `bloomEnabled`); playing a sequence smoothly cross-fades lighting only if the user keeps "Include Lighting" enabled on that bookmark (default ON for effortless Pin 2/6 dusk-to-day transitions).
5. **Phase 1 `TransformControls` Bugfix Included in Wave 2A:** Fixing the `window blur` / `pointercancel` / mid-drag `setShowGizmo(false)` / `setTransformMode` desync in `GuratEngine.ts` lands as the first hygiene step of Wave 2A.
6. **Two-Pass Glow-Mask Selective Bloom:** Uses a half-resolution glow-mask + black depth-occluder pass so saturated red/blue neon & traffic light glow strokes bloom cleanly with zero white-paper washout.
7. **Single Canonical `camera.fov` & Transient Bookmark Lighting:** `camera.fov` is the sole stored lens field (`MIN_FOV` lowered to `10°` for `120mm`; v1 projects preserve `45°`); bookmark lighting interpolation runs as a transient preview override so playback never spams Undo or IndexedDB auto-save.
8. **Fill on Curved 3D Guides & Draw-Time Canvas Bounds Clamping:** Drawing a `Fill` on a non-planar 3D Guide projects cleanly onto the tangent plane at the starting tap; `clipToBounds` clamps points cleanly at draw time.
9. **Orthogonal Group × Canvas Rules:** Visibility/lock intersect strictly; opacity multiplies cleanly; `Ref` is a non-destructive override; temporary `Context Fade` is excluded from exports and Bookmark thumbnails.

---

## 7. Left to the Builder

The implementing engineer has full discretion over:
- Exact Three.js post-processing import paths (`three/examples/jsm/postprocessing/EffectComposer.js`, `UnrealBloomPass.js`, `ShaderPass.js`, `OutputPass.js`) and half-float render target setup.
- Exact GLSL formulas for the 3-band toon diffuse ramp and procedural screen-space paper grain noise.
- Exact thumbnail canvas dimensions for Canvas Plane rail previews (`96×96`) and Camera Bookmark thumbnails (`160×100`).
- Exact animation easing curve helper (`cubicInOut`) and shortest-angle spherical azimuth interpolation math.
- Internal file decomposition inside `src/engine/canvases/`, `src/engine/fills/`, `src/engine/rendering/`, `src/engine/camera/`, and `src/ui/components/`.
