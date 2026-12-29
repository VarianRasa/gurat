# Gurat — Web 3D Sketching App (Feather Reverse-Engineered) Design Document

**Date:** 2026-12-29  
**Project Workspace:** `E:\BIGprojek\gurat`  
**Status:** Ready for User Approval (Builder Check Completed)

---

## 1. Intent & Why

**Gurat** is a free, browser-based 3D sketching application inspired by and reverse-engineered from **Feather** (`feather.art`).

Feather currently requires purchasing an iPad and paying for an iPadOS-only app. Gurat removes both barriers: anyone with a browser—using a desktop mouse, trackpad, pen tablet/stylus, or touchscreen—can sketch freely in 3D space at no cost, without creating an account.

### Core Philosophy
1. **Canvas-First 3D Sketching, Not CAD:** Users draw expressive, pressure-sensitive strokes onto curved 3D scaffolding (**3D Guides**) rather than manipulating polygon vertices or navigating dense 3D modeling menus.
2. **Local-First & Zero-Login Privacy:** No backend or accounts. Projects auto-save directly to the user's browser storage (IndexedDB) and can be saved/opened as portable local `.gurat` files.
3. **Expressive Parametric Brush Engine:** Every stroke is stored as parametric 3D curve data—enabling rich drawing/painting brush types, smooth 3D geometry, post-draw brush/material/pattern swaps, and clean 3D export.
4. **Minimalist Studio UI:** Clean, uncluttered, floating controls inspired by Feather's interface so >90% of the screen stays dedicated to the 3D canvas.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Smooth 60–120fps WebGL2 drawing** in modern desktop and tablet browsers using **Three.js**.
- **Universal Input Engine** supporting mouse, trackpad, stylus/pen tablets (`PointerEvent` pressure & tilt + palm rejection), and multi-touch hand gestures simultaneously without conflicts.
- **Authentic 3D Guide Workflow** (Draw 3D Guide by extruding a screen-drawn curve perpendicular to the view, Primitive Guides, Ground/View Plane fallback, Guide Isolation).
- **Complete 3D Brush Engine** covering sketching, inking, painting, volumetric tubes, ribbons, and scatter brushes; stroke stabilization; Feather's 4 material modes (*Shaded*, *Shadeless*, *Glow*, *Cutout*); procedural surface patterns (*Dot*, *Line*, *Cross*, *Terrazzo*, *Stippled Dot*); and non-destructive post-draw editing.
- **Essential Feather Editing Tools:** Draw / Draw Shape (Line, Circle, Ellipse), Erase (centerline precision) & Vacuum (whole-stroke sweep), Live Mirror symmetry plane, Select & Clipboard, Transform via Feather-style 2D/3D Joystick (+ optional precision gizmo), and Stage Panel (Groups & Environment).
- **Local-First Persistence & Export:** Auto-saved local project gallery (IndexedDB), native `.gurat` save/open, high-resolution PNG/JPG export, and `.glb`/`.gltf` 3D export.
- **Future-Proof 3-Phase Architecture:** Clean extension seams so Phase 2 (*Loft*, *3D Guide Bend*, *3D Liquify*, *Reference 3D/Image Import*) and Phase 3 (*Airbreath Post-Processing*, *Camera Sequencer & Turntable Video/GIF Export*) plug in without rewriting the engine or `.gurat` schema.

### Non-Goals (Phase 1)
- No authentication, cloud storage, real-time multiplayer, or server backend.
- Not a polygon mesh editor, CAD tool, or voxel/boolean sculpting app.
- Phase 2 (*Loft, Bend, 3D Liquify, Reference 3D/Image Import*) and Phase 3 (*Airbreath Bloom/DOF/Toon/Grain, Camera Sequencer, MP4/GIF Turntable*) are architected in seams and schema hooks, not built in Phase 1.

### Anti-Goals (Failure Conditions)
- **Flat, jagged, or laggy strokes** that look like crude debug polylines rather than tactile illustration/painting strokes.
- **"Drawing in an empty void"** where users lose depth orientation because 3D Guide snapping or visual feedback is unclear.
- **Cluttered 3D software UI** (dense sidebars, nested modal dialogs) that breaks the minimalist Feather feel.
- **Input friction or fighting controls** (e.g., lifeless uniform strokes for mouse users, or accidental palm orbit while drawing with a stylus).
- **Data loss on browser refresh** (auto-save must persist reliably across reloads).

---

## 3. Constraints

- **Client-only browser runtime:** Modern Chromium, Firefox, and Safari (desktop & tablet). Powered by WebGL2 via Three.js (`three` + `three-mesh-bvh`).
- **Offline-capable local assets:** All brush alpha/grain textures and procedural patterns are generated deterministically client-side (offscreen Canvas / GLSL) or bundled locally—no external runtime CDN dependencies.
- **Local file portability:** Must work cleanly on browsers both with and without the File System Access API (graceful download/file-input fallback).
- **Performance envelope:** Must sustain smooth drawing and orbiting with 500–2,000 strokes (~200k–500k triangles) on mid-range laptops and modern tablets.
- **Greenfield workspace:** `E:\BIGprojek\gurat` is currently empty.

---

## 4. Architectural Approaches Considered

### Approach 1 (Selected): Pure Imperative Three.js Core Engine + Thin React/Tailwind/Zustand UI Shell
- **`src/engine/`** owns the Three.js `WebGLRenderer`, scene graph, `UniversalInputManager`, BVH-accelerated 3D Guide raycasting, **Parametric 3D Brush Engine**, custom GLSL brush/pattern shaders, tools, command history, and exporters—completely decoupled from React.
- **`src/storage/`** owns IndexedDB project persistence, debounced auto-save, thumbnail generation, and `.gurat` file serialization/deserialization.
- **`src/ui/`** is a thin React + TypeScript + Tailwind CSS + Zustand overlay for Feather's minimalist HUD, brush browser, color/material/pattern controls, Stage panel, and local project gallery.
- **Why chosen:** Zero React reconciler overhead during 120–240Hz drawing input; clean parametric curve-to-mesh pipeline enables post-draw re-brushing, compact `.gurat` files, clean GLB export, and drop-in Phase 2 (*Loft/Liquify*) & Phase 3 (*Post-Processing/Sequencer*) modules; React + Tailwind keeps minimalist UI iteration fast and responsive across desktop and touch devices.
- **Trade-off:** Requires maintaining a disciplined typed facade (`GuratEngine`) + event subscription bridge between the imperative 3D engine and Zustand UI store.

### Approach 2 (Rejected): React Three Fiber (`@react-three/fiber` + `@react-three/drei`) Full-React
- Scene graph, strokes, guides, and HUD all expressed as React components.
- **Why rejected:** Real-time 3D stroke mesh streaming, BVH raycasting, Vacuum erasing, and future 3D Liquify vertex deformation require imperative hot paths that bypass React anyway—adding framework indirection without the clean engine boundary.

### Approach 3 (Rejected): Vanilla TypeScript + Three.js Without UI Framework
- Hand-written DOM/CSS HUD with zero UI framework.
- **Why rejected:** Feather's UI looks minimalist on the surface but houses rich interactive controls (HSV color/material/pattern panel, brush preset browser with live previews, collapsible Stage Group list, onscreen Joystick, local project gallery). Maintaining responsive desktop + touch UI manually slows iteration and increases UI regression risk.

---

## 5. Detailed System Design

### 5.1 High-Level Architecture & Data Flow

```text
+-----------------------------------------------------------------------+
|  UI Shell (React + Tailwind + Zustand)          [src/ui/]             |
|  Top-Right Tools | Left Brush/Color | Bottom Context/Joystick | Stage |
+-----------------------------------+-----------------------------------+
                                    | Commands / State Snapshots
                                    v
+-----------------------------------------------------------------------+
|  GuratEngine Facade & Command History           [src/engine/core/]    |
+-------+-------------------+-------------------+-----------------------+
        |                   |                   |
        v                   v                   v
+---------------+   +---------------+   +-----------------------+
| Universal     |   | 3D Guide      |   | Parametric Brush      |
| Input Engine  |-->| System (BVH)  |-->| Engine & GLSL Shaders |
| [input/]      |   | [guides/]     |   | [brushes/]            |
+---------------+   +---------------+   +-----------------------+
        |                                       |
        v                                       v
+---------------+                       +-----------------------+
| Tool State    |                       | Exporters             |
| Machine       |                       | PNG/JPG + GLB/GLTF    |
| [tools/]      |                       | [export/]             |
+---------------+                       +-----------------------+
                                                |
                                                v
                                        +-----------------------+
                                        | Local-First Storage   |
                                        | IndexedDB + .gurat    |
                                        | [storage/]            |
                                        +-----------------------+
```

### 5.2 Universal Input Engine (`src/engine/input/`)

All pointer input flows through a unified `PointerEvent` pipeline using `getCoalescedEvents()` where available for sub-frame stylus smoothness:

| Device / Mode | Draw / Tool Action | Camera Orbit / Pan / Zoom | Pressure & Dynamics | Gestures / Shortcuts |
| :--- | :--- | :--- | :--- | :--- |
| **Desktop — Mouse Mode (Default)** | Left-click drag | Right-drag or `Space`+Left-drag = Orbit; Middle-drag or `Shift`+Right-drag = Pan; Wheel = Zoom | Velocity-to-pressure curve + automatic start/end taper (toggleable) | Keyboard shortcuts (`B`, `E`, `V`, `S`, `G`, `M`, `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`) |
| **Desktop — Trackpad Mode (1-Click Toggle)** | Left-click / 1-finger drag | 2-finger scroll = Orbit; `Shift`+2-finger scroll = Pan; Pinch (`ctrlKey` wheel) = Zoom | Velocity-to-pressure curve + start/end taper | Same keyboard shortcuts (explicit mode toggle avoids fragile browser `WheelEvent` heuristics) |
| **Stylus / Pen Tablet (Auto-Detected)** | Pen tip contact (`pointerType === 'pen'`) | **Adaptive Feather iPad Mode:** once a pen is detected, 1-finger touch = Orbit, 2-finger drag = Pan, 2-finger pinch = Zoom (with palm rejection while pen hovers/draws + short cooldown) | Native `e.pressure`, `e.tiltX`, `e.tiltY` mapped to width, opacity, and brush angle | 2-finger tap = Undo; 3-finger tap = Redo; pen barrel button = Pan/Orbit |
| **Touch / Hand Only (No Stylus Detected)** | 1-finger drag (plus an onscreen quick-toggle pill for 1-finger Orbit mode) | 2-finger drag = Orbit; 2-finger pinch = Zoom; 3-finger drag = Pan | Velocity-to-pressure curve + taper | 2-finger tap = Undo; 3-finger tap = Redo (Feather-style) |

**Stroke Stabilization (`StrokeStabilizer`):**
- Two configurable modes (matching Feather's *Stable Strokes* slider `0%–100%`):
  1. Adaptive **One-Euro Filter** for responsive low-latency jitter removal at low settings.
  2. **Pulled-string / Exponential moving average** at higher settings for ultra-smooth architectural/product curves.
- Distance-based point sampling in 3D space (prevents clumped duplicate vertices when hovering slowly) + Catmull-Rom spline resampling during mesh generation.

### 5.3 3D Guide System (`src/engine/guides/`)

The 3D Guide is Feather's defining mechanism for making 3D drawing feel as effortless as 2D drawing. Every guide implements a common `GuideSurface` interface exposing a BVH-accelerated raycast hit (`position`, `normal`, `uv`) and visual overlay mesh:

1. **Default Drawing Plane (Implicit Guide):**
   - When no explicit 3D Guide is active, drawing projects onto either the **Ground Plane (Y = 0)** or a **View-Aligned Focal Plane** passing through the camera orbit target (user-switchable in the bottom Guide bar).
2. **Draw 3D Guide (Feather Signature Mechanic):**
   - User activates **Draw 3D Guide** in the bottom context bar and sketches a single freehand curve (or straight line) across the viewport.
   - The curve is projected onto the camera focal plane and **extruded perpendicular to the camera viewing plane** (with configurable depth span) into a smooth, translucent curved 3D sheet rendered with a subtle grid/isoline shader.
   - Immediately becomes the active snapping surface: subsequent brush strokes raycast onto this curved guide via `three-mesh-bvh`, adopting the guide's 3D position and surface normal.
   - Guides can be saved into the scene's guide list, toggled visible/hidden, re-activated, transformed (move/rotate/scale), or deleted.
3. **Primitive 3D Guides:**
   - One-click insertion of **Plane**, **Sphere**, **Cylinder**, **Cube**, **Cone**, and **Torus/Tube** guides at the orbit target, transformable with the Transform Joystick/gizmo.
   - Users draw directly onto the curved surfaces of these primitives to construct heads, vehicles, bottles, characters, or architecture.
4. **Snapping, Boundary & Ownership Rules (Designer Call — Feather-Faithful):**
   - **Single Active Guide:** Strokes always snap strictly to the single **active** 3D Guide (tapping any visible saved guide in the viewport or guide list switches the active guide).
   - **No Mid-Stroke Depth Jumps:** If a stroke starts on an active bounded guide and drags past its edge, the cursor ray clamps smoothly to the nearest boundary point of that guide instead of jumping to a background plane. If a stroke *starts* outside a bounded guide, it projects onto the view-aligned focal plane passing through the guide's center—unless **Guide Lock** is toggled ON, which restricts drawing strictly onto the guide surface.
   - **Guides Are Reusable Stencils:** Moving, rotating, or scaling an existing 3D Guide does **not** move strokes previously drawn on it (letting artists reposition a sphere or curved sheet to sketch the next part).
   - **Saved Guides Location:** Scene-level 3D Guides are managed in a dedicated **Saved Guides popover** right inside the bottom 3D Guide context bar (show/hide, activate, duplicate, transform, delete)—kept cleanly separate from artwork Groups in the Stage panel.
5. **Guide Isolation (Feather's *Isolate by 3D Guide*):**
   - Toggleable **Isolate** button on the active 3D Guide. When enabled, Erase, Vacuum, and Select operate **only** on strokes associated with the active guide (matching `stroke.guideId === activeGuide.id` OR having sample points within surface-proximity tolerance of the active guide mesh), protecting all other strokes in the scene.
6. **Phase 2 Guide Seams (Architected Now, Built in Phase 2):**
   - `GuideType` union reserves `'loft' | 'bent' | 'imported-mesh' | 'reference-image'` so saved `.gurat` projects and `GuideManager` accept them seamlessly later.

### 5.4 Parametric 3D Brush Engine (`src/engine/brushes/`)

#### Core Data Model (`StrokeData`)
Every stroke is stored parametrically—never as raw baked triangles:
```ts
interface StrokePoint {
  position: [number, number, number];
  normal: [number, number, number]; // Guide surface normal (or camera-facing fallback)
  pressure: number;                 // 0..1 (native stylus or velocity-simulated)
  tilt: [number, number];           // Normalized tiltX, tiltY (0,0 for mouse)
  t: number;                        // Normalized arc-length progress 0..1
}

interface StrokeMaterialConfig {
  color: string;                    // Hex color
  opacity: number;                  // 0..1
  mode: 'shaded' | 'shadeless' | 'glow' | 'cutout';
  pattern: 'none' | 'dot' | 'line' | 'cross' | 'terrazzo' | 'stippled';
  patternIntensity: number;         // 0..1
  patternAngle: number;             // radians
  patternContrast: number;          // 0..1
  patternScale: number;             // relative tiling
}

interface StrokeData {
  id: string;
  groupId: string;
  guideId: string | null;
  brushId: string;
  size: number;                     // Base world-space radius/width
  material: StrokeMaterialConfig;
  points: StrokePoint[];
}
```

#### Four Pluggable 3D Geometry Builders
Each brush preset selects one of four specialized 3D geometry builders so every medium looks and feels genuinely distinct in 3D space:
1. **Ribbon / Flat Strip Builder (`ribbon`):** Generates a smooth subdivided strip oriented tangent to the curve and aligned with the 3D Guide surface normal (with slight z-offset bias along normal to prevent z-fighting with guides and overlapping strokes). Supports smooth width tapering and calligraphy nib angle.
2. **Tapered Tube / Volumetric Builder (`tube`):** Generates a smooth 3D tube using **Parallel Transport (Bishop) frames** to avoid Frenet-frame twisting glitches at inflection points, with customizable cross-section (round, oval, square-bevel) and tapered rounded end-caps.
3. **Textured Bristle / Painterly Strip Builder (`textured-ribbon`):** Multi-layered or UV-tiled alpha-textured ribbon driven by deterministic procedural offscreen-canvas brush grain textures (charcoal grain, pencil tooth, gouache dry edges, watercolor wet bleed, marker chisel).
4. **Instanced Stamp / Scatter Builder (`scatter`):** Places arc-length-spaced oriented cards/stamps along the 3D curve with configurable jitter (scale, rotation, normal offset, color variance) for foliage, leaves, grass, stipple, spray, and expressive painterly dabs.

#### Phase 1 Built-in Brush Library (16+ Curated Presets in 4 Categories)
- **Sketch & Ink:** `Technical Pen` (crisp uniform tube), `Tapered Ink` (expressive comic/concept ribbon), `Graphite Pencil` (grainy tooth strip), `Soft Charcoal` (wide textured dry edge), `Fine Liner` (ultra-crisp shadeless/cutout).
- **Paint & Traditional:** `Round Paint` (volumetric smooth tube), `Flat Brush` (wide normal-aligned bristle ribbon), `Gouache` (opaque textured flat), `Watercolor` (translucent soft-edged layered ribbon), `Dry Bristle` (streaky textured strip), `Impasto Oil` (thick oval-section shaded tube).
- **3D & Graphic:** `Calligraphy Ribbon` (angle-sensitive flat ribbon), `3D Tube` (full shaded cylinder), `Chisel Marker` (semi-transparent beveled ribbon), `Neon Glow` (emissive tube defaulting to `glow` mode).
- **Texture & Nature:** `Foliage / Leaves` (3D scattered leaf stamps along curve), `Spray / Splatter` (scattered soft droplets), `Dotted / Stipple` (arc-length spaced dot stamps).

*Users can also tweak per-brush dynamics (Size, Opacity, Pressure Sensitivity toggle, Stable Stroke level, Material Mode, and Procedural Pattern) and apply changes to **already-drawn selected strokes** non-destructively.*

#### Custom GLSL Material & Procedural Pattern Shader
- Built on Three.js `ShaderMaterial` / extended `MeshStandardMaterial` (`onBeforeCompile`) so strokes share a fast, consistent rendering path:
  - **Shaded:** Soft 3-point studio lighting + shadow receiving/casting + subtle rim definition so 3D form reads clearly.
  - **Shadeless:** Pure flat illustration color (ideal for linework, cel/comic sketching, architectural ink).
  - **Glow:** High-emissive unlit core with soft edge falloff (enhanced further when Phase 3 Bloom is added).
  - **Cutout:** Crisp alpha-tested (`alphaTest`) textured edges for graphic foliage, paper-cut, and inked textures without depth-sorting artifacts.
  - **Procedural Patterns (`Dot`, `Line`, `Cross`, `Terrazzo`, `Stippled Dot`):** Computed analytically in the fragment shader along stroke UVs or triplanar world coordinates with live `intensity`, `angle`, and `contrast` controls—matching Feather's Color Panel pattern system with zero blurry bitmap stretching.

#### Live Drawing Optimization
- During pointer drag, the active stroke updates a pre-allocated dynamic `BufferGeometry` (updating only changed vertex ranges + `drawRange`) to maintain 60–120fps with zero per-frame allocation stalls.
- On pointer up, the stroke commits to a compact immutable `BufferGeometry`, attaches to its active Group, pushes an undoable `AddStrokeCommand`, and schedules debounced IndexedDB auto-save.

### 5.5 Editing & Creation Tools (`src/engine/tools/`)

1. **Draw & Draw Shape:**
   - Freehand drawing snapped to the active 3D Guide (or default plane).
   - **Draw Shape sub-mode:** Straight Line, Circle, and Ellipse projected cleanly onto the active 3D Guide surface with live interactive preview before release.
2. **Erase & Vacuum:**
   - **Erase:** Matches Feather's centerline-targeting mechanic—sweeps a screen-space/ray radius against stroke centerlines, splitting strokes cleanly at erased segments (preserving remaining ends as valid parametric strokes!).
   - **Vacuum:** Clicking the Erase icon a second time (or hotkey) toggles **Vacuum**, immediately deleting any entire stroke whose centerline intersects the brush cursor.
   - Respects active Guide Isolation and locked/hidden Groups.
3. **Select & Clipboard:**
   - Tap a stroke to select, or drag a lasso/box marquee to select multiple strokes; supports Shift-add/remove and Select All in Group.
   - **Clipboard actions:** Copy, Paste, Duplicate (offset or in-place), Delete, Move to Group, and **Post-Draw Restyle** (change brush, size, color, opacity, material mode, or pattern on all selected strokes at once).
4. **Transform (Feather 2D/3D Joystick + Optional Gizmo):**
   - When strokes or a 3D Guide are selected, the bottom context bar reveals Feather's signature **Transform Joystick**:
     - Switchable **Move / Rotate / Scale** modes.
     - Dragging the onscreen 2D Joystick smoothly translates/rotates/scales relative to camera axes; a secondary Z-slider handles depth push/pull—fast on both touch and mouse!
     - Desktop users can also toggle a classic Three.js **3D Transform Gizmo** (X/Y/Z handles) for exact axis-aligned adjustments.
5. **Live Mirror:**
   - Toggleable symmetry plane (default YZ plane at `X = 0`, customizable to XY, XZ, or repositioned via Transform).
   - Renders a subtle translucent mirror divider in the viewport.
   - **Mirror Coupling Rule (User Decision):** Symmetry is **active strictly while Live Mirror is toggled ON**:
     - While Live Mirror is **ON**: **Draw** previews and commits mirrored stroke geometry across the live plane (world-space reflection—no guide duplication required); **Erase**, **Vacuum**, and **Transform** mirror their spatial operation symmetrically across the active mirror plane.
     - Once Live Mirror is **OFF**: every stroke is completely independent so artists can easily add asymmetric details, erase one side, or tweak strokes individually without unlinking steps. Undo/Redo still groups strokes created in the same mirrored Draw gesture as a single atomic command.
6. **Undo / Redo (`CommandHistory`):**
   - Full command-pattern stack (up to 100 steps) covering Draw, Erase/Vacuum, Transform, Restyle, Mirror, Guide creation/editing, and Group operations.

### 5.6 Stage Panel (`src/engine/stage/`)

Matches Feather's clean 3-tab Stage Panel structure (collapsible right drawer):
1. **Group Tab (Flat List in Phase 1 + Whole-Group Transform):**
   - Flat ordered list of 3D Groups in Phase 1 (`parentId: string | null` reserved in the `.gurat` Group schema for optional future nesting without schema migration).
   - Actions: create, rename, color-badge, reorder, toggle visibility, lock, solo, duplicate, merge, delete, and **Select Group** (selects all strokes in that group so the user can move/rotate/scale the entire group as a single unit via the Transform Joystick or Gizmo). Active group receives new strokes.
2. **Environment Tab:**
   - Background presets (Paper White, Warm Sketch, Soft Mist, Studio Neutral, Dark Slate, Midnight) + custom color picker.
   - Ground grid visibility toggle & opacity.
   - Studio light direction azimuth/elevation control + soft shadow toggle.
   - *(Phase 3 seam: Airbreath Post-Processing toggles — Bloom, Depth of Field, Toon, Grain, Pixelate).*
3. **Resource Tab (Phase 1 stub / Phase 2 active):**
   - Cleanly present in architecture; in Phase 1 shows "Import Referensi 3D & Gambar (Fase 2)" or stays hidden behind Phase 2 feature flag (builder's call—default: hide empty unfinished tabs in v1 UI so the minimalist interface stays pure and uncluttered!).

### 5.7 Local-First Storage & Exporters (`src/storage/` & `src/engine/export/`)

- **IndexedDB Workspace (`gurat-db`):**
  - Stores projects (`id`, `name`, `updatedAt`, `thumbnailDataUrl`, `serializedProject`).
  - **Auto-Save:** Debounced 1.5s after any history mutation + immediate flush on `pagehide` / `visibilitychange`.
  - **Local Project Gallery:** Minimalist modal/home view to create a New Sketch, resume existing local sketches with 3D thumbnails, duplicate, rename, delete, or import a `.gurat` file.
- **Native `.gurat` File Format:**
  - Human-debuggable versioned JSON (`{ schemaVersion: 1, app: "gurat", ... }`) with compact rounded numeric arrays (`[x,y,z,nx,ny,nz,p]` rounded to 4 decimals) so a 1,000-stroke sketch stays under ~1–2 MB.
  - **Save / Open:** Uses File System Access API (`showSaveFilePicker` / `showOpenFilePicker`) when supported so desktop users get true `Ctrl+S` overwrite to their local disk, falling back smoothly to browser download + file picker on Safari/Firefox/mobile.
- **Exporters:**
  - **Image Export (PNG / JPG):** 1x, 2x, or 4x resolution snapshot with optional transparent background (hiding 3D guides & grid automatically during capture).
  - **3D Model Export (GLB / GLTF):** Uses Three.js `GLTFExporter` to bake visible groups and strokes into clean PBR/Unlit triangle meshes with vertex colors & procedural textures baked into standard materials so exported sketches open cleanly in Blender, Cinema 4D, Unity, and web viewers.

### 5.8 Minimalist UI/UX Layout (Feather-Inspired)

```text
+-----------------------------------------------------------------------------+
| [ = Gurat | Untitled Sketch ]         [Draw|Shape] [Erase] [Sel] [Mir] [Stg]|
|                                                                             |
| +--------+                                                       +--------+ |
| | Brush  |                                                       | Stage  | |
| | [Icon] |                                                       | (slide)| |
| |   ||   |                                                       | Groups | |
| |  Size  |                    3D Viewport                        |  Env   | |
| |   ||   |              (90%+ open canvas area)                  +--------+ |
| | Opacity|                                                                  |
| |  (O)   |                  [ 3D Guide Grid ]                               |
| | Color  |                                                                  |
| | [Undo] |                                                                  |
| | [Redo] |                                                                  |
| +--------+                                                                  |
|                                                                             |
|              [ Draw 3D Guide | Primitives | Plane | Isolate ]               |
|                (or Transform Joystick when selection active)                |
+-----------------------------------------------------------------------------+
```

- **Aesthetic Direction:** Ultra-clean, quiet studio chrome—translucent floating glass pills (`backdrop-blur`), soft hairline borders, crisp geometric monochrome icons, zero marketing clutter, and a 1-click **Light Studio / Dark Studio** UI theme toggle (default: airy neutral Light Studio mirroring Feather's signature look).
- **Popovers over Modals:** Tapping the **Brush Icon** opens a compact floating Brush Library popover (categorized with live stroke-curve previews); tapping the **Color Swatch** opens the floating Color + Material (`Shaded / Shadeless / Glow / Cutout`) + Pattern (`Dot / Line / Cross / Terrazzo / Stippled` + sliders) popover—both auto-dismissing cleanly the moment the user starts drawing on the canvas!
- **Responsive Touch & Desktop Ergonomics:** Hit targets >= 40px on touch viewports; subtle keyboard shortcut badges on desktop hover; camera orientation cube/reset button tucked discreetly in the bottom-right corner.

---

## 6. Phased Delivery Roadmap

| Phase | Scope | Outcome |
| :--- | :--- | :--- |
| **Phase 1 (Current Target — Core Studio v1)** | Universal Input Engine; 3D Guide (Draw 3D Guide, Primitives, Ground/View Plane, Isolate); Complete Parametric Brush Engine (4 geometry builders, 16+ brushes, 4 material modes, 5 procedural patterns, post-draw restyle); Draw Shape (Line/Circle/Ellipse); Erase & Vacuum; Select/Clipboard; Transform Joystick + Gizmo; Live Mirror; Stage Panel (Group & Environment); Minimalist Feather-like UI; Local-first IndexedDB Gallery + `.gurat` Save/Open + PNG/GLB Export. | A genuinely usable, silky-smooth free web 3D sketching studio that already feels like Feather. |
| **Phase 2 (Advanced 3D Guide & Sculpting)** | **Loft** (generate curved 3D Guide by connecting 2+ drawn curves with a Tension slider); **3D Guide Bend / Revolve**; **3D Liquify** (*Push*, *Pinch*, *Comb* deforming `StrokePoint[]` control points); **Reference Import** (2D blueprint images as planes + 3D GLB/OBJ models usable as drawing guides). | Full spatial sketching & organic reshaping parity with Feather's signature power tools. |
| **Phase 3 (Airbreath Polish & Presentation)** | **Airbreath Rendering Suite** (post-processing Bloom, Depth of Field, Toon shading, Film Grain, Pixelation); **Camera Sequencer / Storyboard** (capture multi-angle keyframes & smooth camera playback); **Turntable & Sequence Export** (WebM/MP4/GIF). | Showcase-ready rendering, lighting, and animated storytelling right in the browser. |

---

## 7. Decisions Made by Designer (Defaults User Can Override)

1. **Default UI Theme:** Neutral Light Studio (airy off-white canvas + frosted translucent pills, matching Feather's iconic look), with a 1-click toggle to Dark Studio.
2. **Stage Resource Tab in Phase 1:** Hidden in Phase 1 UI (instead of showing a disabled "Coming Soon" tab) to keep the minimalist interface spotless until Phase 2 Reference Import lands.
3. **3D Guide Snapping, Stencil Reuse & Saved Guides Popover:** Strokes snap strictly to the single active guide and clamp at guide boundaries mid-stroke (zero depth jumps); moving/scaling a guide does not move existing strokes; saved guides are managed in a popover on the bottom Guide bar rather than mixed into Stage Groups; Guide Isolation checks `guideId` + surface-proximity tolerance.
4. **Stage Groups Structure:** Flat Group list in Phase 1 (with `parentId: null` reserved in `.gurat` schema) plus a 1-click **Select Group** action to transform an entire group as a unit.
5. **Desktop Mouse vs. Trackpad Toggle:** Explicit 1-click `Mouse / Trackpad` navigation switch in Quick Settings instead of fragile browser `WheelEvent` heuristics.
6. **Export Baking:** When exporting `.glb`, strokes using procedural shader patterns bake to clean standard PBR/Unlit materials with their base color/emissive/alpha (procedural pattern baking to canvas texture optional/best-effort in v1).
7. **Offline PWA Support:** Include a clean web app manifest so desktop/tablet users can optionally "Install Gurat" to their home screen/dock for full-screen native-like sketching.

---

## 8. Left to the Builder

The implementing engineer has full discretion over:
- Exact dependency versions (Vite, React 19, TypeScript, Tailwind CSS, Zustand, Three.js, `three-mesh-bvh`, Lucide icons or custom SVG icons, `idb` vs raw IndexedDB wrapper).
- Internal file/directory breakdown inside `src/engine/`, `src/storage/`, and `src/ui/`.
- Exact GLSL shader implementation details for procedural patterns and studio lighting uniforms.
- Exact offscreen-canvas procedural generators for brush grain alpha textures (dimensions, noise seeds, preset tuning parameters).
- Exact keyboard shortcut map beyond standard conventions (`B`, `E`, `V`, `S`, `G`, `M`, `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`, `Ctrl/Cmd+S`, `Delete/Backspace`, `Space`).
- Testing strategy for pure geometry/engine math (`StrokeStabilizer`, `ParallelTransport`, centerline erase splitting, `.gurat` round-trip serialization) and visual verification.
