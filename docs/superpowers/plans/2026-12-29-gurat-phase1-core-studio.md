# Gurat Phase 1 (Core Studio) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Phase 1 (Core Studio v1) of **Gurat**, a free, local-first web 3D sketching application reverse-engineered from Feather (`feather.art`) using Three.js.

**Architecture:** Imperative framework-agnostic Three.js 3D engine (`src/engine/`) backed by a parametric 3D curve data model, BVH-accelerated 3D Guide snapping, 4 pluggable stroke geometry builders, and custom GLSL material/pattern shaders; paired with a local-first IndexedDB + `.gurat` storage layer (`src/storage/`) and a thin, Feather-inspired minimalist React + Tailwind + Zustand UI shell (`src/ui/`).

**Tech Stack:** Vite, TypeScript, React 19, Tailwind CSS v4, Zustand, Three.js, `three-mesh-bvh`, Lucide React icons, Vitest, `@testing-library/react`, `fake-indexeddb` (tests).

**Spec:** [docs/superpowers/specs/2026-12-29-gurat-3d-sketching-design.md](../specs/2026-12-29-gurat-3d-sketching-design.md)

---

## Global Constraints

- Client-only browser runtime (WebGL2 via Three.js, IndexedDB, Pointer Events API); zero backend, zero login, zero external runtime CDN asset dependencies.
- All brush grain textures and procedural patterns (`dot`, `line`, `cross`, `terrazzo`, `stippled`) are generated deterministically client-side or computed analytically in GLSL.
- Strokes are always stored parametrically (`StrokeData` with `StrokePoint[]`), never as raw baked triangles, so post-draw restyling, `.gurat` persistence, and future Phase 2 *3D Liquify* work seamlessly.
- Universal input supports Desktop Mouse Mode (default), Desktop Trackpad Mode (1-click toggle), Stylus/Pen Tablet (auto-detected Feather iPad mode + palm rejection), and Finger-Only Multi-Touch simultaneously without conflict.
- Local-first persistence: debounced 1.5s IndexedDB auto-save + `visibilitychange`/`pagehide` flush + native `.gurat` (`schemaVersion: 1`) file save/open via File System Access API with `<a download>`/`<input type="file">` fallback.
- Minimalist Feather-inspired UI: >90% open 3D canvas, default Neutral Light Studio theme with 1-click Dark Studio toggle, >=40px touch hit targets, popovers auto-dismiss when drawing begins, Resource tab hidden in Phase 1.
- Never let React re-render per pointer-move frame during active drawing; high-frequency drawing runs imperatively inside `src/engine/`.
- Reserve Phase 2/3 extension hooks (`GuideType` union including `'loft' | 'bent' | 'imported-mesh' | 'reference-image'`, `GroupData.parentId: string | null`) in types and `.gurat` schema.

## Review Focus

1. **Single-point tap / ultra-short stroke (`1–2` samples):** Tapping canvas must produce a valid dot/dab mesh with finite positions/normals/UVs (zero NaN or degenerate zero-area crashes) — pinned in **Task 3**.
2. **Mid-stroke drag off a bounded 3D Guide edge (e.g., Sphere or finite curved sheet):** Raycasting must clamp smoothly to the nearest boundary point of the active guide instead of jumping in depth to a background plane — pinned in **Task 5**.
3. **Palm contact during stylus hover/draw & rapid pen-lift cooldown (250ms):** Touch contacts must be suppressed while a pen is active or within cooldown so palms never trigger accidental orbit jumps or stray strokes — pinned in **Task 6**.
4. **Centerline Erase splitting near endpoints & Live Mirror ON/OFF coupling:** Erasing must discard degenerate `< 2`-point remnants cleanly and mirror splits/erases/transforms across the active mirror plane strictly while Live Mirror is ON (independent once OFF) — pinned in **Task 7**.
5. **Corrupt, truncated, or future-version `.gurat` file import:** Deserializing invalid JSON/schema must return a structured error without mutating active state, while unknown forward-compatible fields from future phases must hydrate safely — pinned in **Task 9**.

---

## File Structure

```text
E:\BIGprojek\gurat\
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
├── vitest.config.ts
├── public/
│   └── manifest.webmanifest
├── src/
│   ├── main.tsx
│   ├── App.tsx
│   ├── index.css
│   ├── engine/
│   │   ├── core/
│   │   │   ├── types.ts                  # Canonical domain types & factory defaults
│   │   │   ├── EventBus.ts               # Typed pub/sub bridge for engine -> UI
│   │   │   ├── CommandHistory.ts         # 100-step undo/redo command stack
│   │   │   ├── CameraRig.ts              # Damped orbit/pan/zoom + view presets
│   │   │   └── GuratEngine.ts            # Top-level imperative Three.js facade
│   │   ├── stage/
│   │   │   └── StageManager.ts           # Flat Group list + Environment/lighting state
│   │   ├── brushes/
│   │   │   ├── BrushPresets.ts           # 18 curated presets in 4 categories
│   │   │   ├── ParallelTransport.ts      # Bishop frames + Catmull-Rom resampling
│   │   │   ├── StrokeGeometryBuilder.ts  # 4 builders (ribbon/tube/textured-ribbon/scatter) + dynamic buffer
│   │   │   ├── BrushTextureFactory.ts    # Seeded procedural alpha/grain textures (headless-safe)
│   │   │   └── StrokeMaterialFactory.ts  # 4 modes (shaded/shadeless/glow/cutout) + 5 GLSL patterns
│   │   ├── guides/
│   │   │   ├── GuideGeometry.ts          # Extruded view-perpendicular guide + 6 primitives + guide shader
│   │   │   └── GuideManager.ts           # Single active guide, BVH raycast, boundary clamp, lock, isolate
│   │   ├── input/
│   │   │   ├── StrokeStabilizer.ts       # One-Euro + pulled-string smoothing + velocity pressure
│   │   │   └── UniversalInputManager.ts  # Mouse/Trackpad/Stylus/Touch router + palm rejection
│   │   ├── tools/
│   │   │   ├── MirrorMath.ts             # Plane reflection math for points/normals/strokes
│   │   │   ├── EraseMath.ts              # Centerline splitting + Vacuum intersection
│   │   │   ├── DrawShapeMath.ts          # Line/Circle/Ellipse projected onto GuideSurface
│   │   │   └── ToolController.ts         # Draw, Shape, Erase, Vacuum, Select, Clipboard, Transform, Mirror
│   │   └── export/
│   │       └── SceneExporter.ts          # PNG/JPG (1x/2x/4x + alpha) + GLB/GLTF baking
│   ├── storage/
│   │   ├── GuratSerializer.ts            # Versioned .gurat JSON codec (4-decimal rounding + validation)
│   │   └── ProjectStore.ts               # IndexedDB gurat-db + debounced auto-save + FS Access API
│   └── ui/
│       ├── store/
│       │   └── useGuratStore.ts          # Thin Zustand mirror of engine UI state
│       └── components/
│           ├── ViewportCanvas.tsx        # Imperative Three.js canvas host
│           ├── TopBar.tsx                # Project menu + top-right Tool Pill Bar
│           ├── BrushSidebar.tsx          # Left brush/size/opacity/color/undo-redo bar
│           ├── BrushLibraryPopover.tsx   # 4-category brush browser with curve previews
│           ├── ColorMaterialPopover.tsx  # HSV color + 4 Material modes + 5 Pattern sliders
│           ├── BottomContextDock.tsx     # Dynamic 3D Guide bar / 2D-3D Transform Joystick / Touch Orbit pill
│           ├── StageDrawer.tsx           # Right collapsible Stage Panel (Groups + Environment)
│           ├── CameraCubeWidget.tsx      # Discreet bottom-right view cube / camera reset
│           ├── ProjectGalleryModal.tsx   # Local IndexedDB sketch gallery + .gurat open
│           └── ExportModal.tsx           # PNG/JPG, GLB/GLTF, and local .gurat save dialog
└── tests/
    └── engine|storage|ui/...             # Co-located unit & component tests matching src/
```

---

### Task 1: Project Scaffolding, Core Domain Types & EventBus

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `index.html`, `public/manifest.webmanifest`, `src/index.css`, `src/main.tsx`
- Create: `src/engine/core/types.ts`
- Create: `src/engine/core/EventBus.ts`
- Test: `tests/engine/core/core.test.ts`

**Interfaces:**
- Consumes: none (foundation task)
- Produces:
  - `src/engine/core/types.ts`: `Vec3`, `StrokePoint`, `MaterialMode`, `PatternType`, `StrokeMaterialConfig`, `StrokeData`, `GuideType`, `PrimitiveKind`, `GuideData`, `GroupData`, `EnvironmentConfig`, `MirrorPlaneConfig`, `CameraState`, `ToolId`, `ShapeKind`, `NavigationMode`, `ThemeMode`, `GuratProject`, `createDefaultMaterial(): StrokeMaterialConfig`, `createDefaultProject(id: string, name?: string): GuratProject`
  - `src/engine/core/EventBus.ts`: `EventBus<TEvents>` with `on<K>(event, listener): () => void`, `emit<K>(event, payload): void`, `clear(): void`

- [ ] **Step 1: Initialize project toolchain & PWA manifest**

Scaffold `package.json` with Vite, React 19, TypeScript, Tailwind CSS v4 (`@tailwindcss/vite`), `three`, `@types/three`, `three-mesh-bvh`, `zustand`, `lucide-react`, and dev deps `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `fake-indexeddb`. Run `npm install`. Create `tsconfig.json` (strict mode, bundler moduleResolution), `vite.config.ts`, `vitest.config.ts` (`environment: 'jsdom'`), `index.html`, and `public/manifest.webmanifest` (name `"Gurat"`, display `"standalone"`).

- [ ] **Step 2: Write the failing test in `tests/engine/core/core.test.ts`**

```ts
import { describe, it, expect, vi } from 'vitest';
import { EventBus } from '../../../src/engine/core/EventBus';
import { createDefaultMaterial, createDefaultProject } from '../../../src/engine/core/types';

describe('Core types & EventBus', () => {
  it('creates a valid default project with schemaVersion 1 and flat group with parentId null', () => {
    const project = createDefaultProject('proj-1', 'Untitled Sketch');
    expect(project.schemaVersion).toBe(1);
    expect(project.app).toBe('gurat');
    expect(project.groups).toHaveLength(1);
    expect(project.groups[0].parentId).toBeNull();
    expect(project.activeGroupId).toBe(project.groups[0].id);
    expect(project.guides).toEqual([]);
    expect(project.strokes).toEqual([]);
    expect(project.mirror.enabled).toBe(false);
    expect(project.mirror.axis).toBe('x');
  });

  it('creates default stroke material matching Feather modes and patterns', () => {
    const mat = createDefaultMaterial();
    expect(mat.mode).toBe('shaded');
    expect(mat.pattern).toBe('none');
    expect(mat.opacity).toBe(1);
  });

  it('delivers and unsubscribes typed events on EventBus', () => {
    const bus = new EventBus<{ changed: { count: number } }>();
    const fn = vi.fn();
    const unsub = bus.on('changed', fn);
    bus.emit('changed', { count: 2 });
    unsub();
    bus.emit('changed', { count: 3 });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith({ count: 2 });
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/engine/core/core.test.ts`
Expected: FAIL (cannot resolve `EventBus` / `types`).

- [ ] **Step 4: Implement `src/engine/core/types.ts` and `src/engine/core/EventBus.ts`**

Implement all canonical domain interfaces matching Spec Sections 5.3, 5.4, 5.6, and 5.7 (including `GuideType = 'extruded' | 'primitive' | 'loft' | 'bent' | 'imported-mesh' | 'reference-image'` and `GroupData.parentId: string | null`), plus `createDefaultMaterial()`, `createDefaultProject(id, name)`, and `EventBus<TEvents>`.

- [ ] **Step 5: Run test & typecheck to verify pass**

Run: `npx vitest run tests/engine/core/core.test.ts && npx tsc --noEmit`
Expected: PASS (3 tests passing, 0 TS errors).

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat: scaffold Gurat workspace, core domain types, and EventBus"
```

---

### Task 2: Command History (Undo/Redo) & Stage Manager (Groups & Environment)

**Files:**
- Create: `src/engine/core/CommandHistory.ts`
- Create: `src/engine/stage/StageManager.ts`
- Test: `tests/engine/core/history-and-stage.test.ts`

**Interfaces:**
- Consumes: `GroupData`, `EnvironmentConfig`, `StrokeData` from `src/engine/core/types.ts`
- Produces:
  - `src/engine/core/CommandHistory.ts`: `interface EngineCommand { label: string; execute(): void; undo(): void; }`, `class CommandHistory { constructor(maxSteps?: number); execute(cmd: EngineCommand): void; pushExecuted(cmd: EngineCommand): void; undo(): boolean; redo(): boolean; canUndo(): boolean; canRedo(): boolean; clear(): void; }`
  - `src/engine/stage/StageManager.ts`: `ENVIRONMENT_PRESETS`, `class StageManager { getGroups(): GroupData[]; getActiveGroupId(): string; setActiveGroup(id: string): void; createGroup(name?: string, color?: string): GroupData; renameGroup(id: string, name: string): void; setGroupColor(id: string, color: string): void; setGroupVisibility(id: string, visible: boolean): void; setGroupLocked(id: string, locked: boolean): void; toggleSoloGroup(id: string): void; reorderGroup(id: string, targetIndex: number): void; deleteGroup(id: string): boolean; mergeGroupDown(id: string, reassignStrokes: (fromId: string, toId: string) => void): boolean; isGroupEditable(id: string): boolean; isGroupVisible(id: string): boolean; getEnvironment(): EnvironmentConfig; updateEnvironment(patch: Partial<EnvironmentConfig>): void; applyPreset(presetId: string): void; serialize(): { groups: GroupData[]; activeGroupId: string; environment: EnvironmentConfig }; hydrate(data: { groups: GroupData[]; activeGroupId: string; environment: EnvironmentConfig }): void; }`

- [ ] **Step 1: Write the failing test in `tests/engine/core/history-and-stage.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { CommandHistory } from '../../../src/engine/core/CommandHistory';
import { StageManager, ENVIRONMENT_PRESETS } from '../../../src/engine/stage/StageManager';

describe('CommandHistory', () => {
  it('executes, undoes, redoes, clears redo on new push, and caps at 100 steps', () => {
    let val = 0;
    const history = new CommandHistory(100);
    for (let i = 0; i < 105; i++) {
      history.execute({ label: 'inc', execute: () => { val++; }, undo: () => { val--; } });
    }
    expect(val).toBe(105);
    let undoCount = 0;
    while (history.undo()) undoCount++;
    expect(undoCount).toBe(100);
    expect(val).toBe(5);
    expect(history.redo()).toBe(true);
    expect(val).toBe(6);
    history.execute({ label: 'branch', execute: () => { val += 10; }, undo: () => { val -= 10; } });
    expect(history.canRedo()).toBe(false);
  });
});

describe('StageManager', () => {
  it('prevents deleting the last group, handles solo visibility, and merges strokes down', () => {
    const stage = new StageManager();
    const g1 = stage.getGroups()[0];
    expect(stage.deleteGroup(g1.id)).toBe(false);

    const g2 = stage.createGroup('Details');
    stage.toggleSoloGroup(g2.id);
    expect(stage.isGroupVisible(g2.id)).toBe(true);
    expect(stage.isGroupVisible(g1.id)).toBe(false);
    stage.toggleSoloGroup(g2.id);
    expect(stage.isGroupVisible(g1.id)).toBe(true);

    const reassigned: Array<[string, string]> = [];
    expect(stage.mergeGroupDown(g2.id, (from, to) => reassigned.push([from, to]))).toBe(true);
    expect(reassigned).toEqual([[g2.id, g1.id]]);
    expect(stage.getGroups()).toHaveLength(1);
    expect(stage.getActiveGroupId()).toBe(g1.id);
  });

  it('applies environment presets including Light Studio and Dark Slate', () => {
    const stage = new StageManager();
    expect(ENVIRONMENT_PRESETS.length).toBeGreaterThanOrEqual(6);
    stage.applyPreset('dark-slate');
    expect(stage.getEnvironment().presetId).toBe('dark-slate');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/engine/core/history-and-stage.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `CommandHistory.ts` and `StageManager.ts`**

Implement ring/array capped 100-step undo/redo in `CommandHistory.ts`. Implement flat Group list (`parentId: null`), solo override tracking, lock/visibility checks, merge-down stroke reassignment callback, and the 6 spec environment presets (`paper-white`, `warm-sketch`, `soft-mist`, `studio-neutral`, `dark-slate`, `midnight`) in `StageManager.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/engine/core/history-and-stage.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/engine/core/CommandHistory.ts src/engine/stage/StageManager.ts tests/engine/core/history-and-stage.test.ts
git commit -m "feat: add 100-step CommandHistory and StageManager for Groups & Environment"
```

---

### Task 3: Parametric 3D Brush Engine — Presets, Parallel Transport & 4 Geometry Builders

**Files:**
- Create: `src/engine/brushes/BrushPresets.ts`
- Create: `src/engine/brushes/ParallelTransport.ts`
- Create: `src/engine/brushes/StrokeGeometryBuilder.ts`
- Test: `tests/engine/brushes/stroke-geometry.test.ts`

**Interfaces:**
- Consumes: `StrokeData`, `StrokePoint`, `MaterialMode` from `src/engine/core/types.ts`
- Produces:
  - `src/engine/brushes/BrushPresets.ts`: `BrushCategory = 'sketch' | 'paint' | 'graphic' | 'nature'`, `BrushGeometryKind = 'ribbon' | 'tube' | 'textured-ribbon' | 'scatter'`, `BrushPreset`, `BRUSH_PRESETS: readonly BrushPreset[]` (18 presets), `getBrushPreset(id: string): BrushPreset`
  - `src/engine/brushes/ParallelTransport.ts`: `TransportFrame { position: THREE.Vector3; tangent: THREE.Vector3; normal: THREE.Vector3; binormal: THREE.Vector3; radius: number; t: number }`, `resampleStrokePoints(points: StrokePoint[], subdivisionsPerSegment?: number): StrokePoint[]`, `computeParallelTransportFrames(points: StrokePoint[], baseRadius: number, taperStart: number, taperEnd: number): TransportFrame[]`
  - `src/engine/brushes/StrokeGeometryBuilder.ts`: `buildStrokeGeometry(stroke: StrokeData, preset?: BrushPreset): THREE.BufferGeometry`, `class DynamicStrokeBuffer { readonly geometry: THREE.BufferGeometry; update(stroke: StrokeData, preset?: BrushPreset): void; reset(): void; dispose(): void; }`

- [ ] **Step 1: Write the failing test in `tests/engine/brushes/stroke-geometry.test.ts`**

Includes **Review Focus #1** (single-point tap & 2-point short strokes across all 4 builders):

```ts
import { describe, it, expect } from 'vitest';
import { BRUSH_PRESETS, getBrushPreset } from '../../../src/engine/brushes/BrushPresets';
import { computeParallelTransportFrames } from '../../../src/engine/brushes/ParallelTransport';
import { buildStrokeGeometry, DynamicStrokeBuffer } from '../../../src/engine/brushes/StrokeGeometryBuilder';
import { createDefaultMaterial, StrokeData, StrokePoint } from '../../../src/engine/core/types';

function makeStroke(brushId: string, points: StrokePoint[]): StrokeData {
  return {
    id: 's1', groupId: 'g1', guideId: null, brushId, size: 0.08,
    material: createDefaultMaterial(), points,
  };
}

function assertFiniteGeometry(geo: import('three').BufferGeometry) {
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  expect(pos.count).toBeGreaterThan(0);
  expect(norm.count).toBe(pos.count);
  expect(uv.count).toBe(pos.count);
  for (let i = 0; i < pos.array.length; i++) expect(Number.isFinite(pos.array[i])).toBe(true);
  for (let i = 0; i < norm.array.length; i++) expect(Number.isFinite(norm.array[i])).toBe(true);
}

describe('BrushPresets & ParallelTransport', () => {
  it('provides at least 16 presets across all 4 categories and 4 builders', () => {
    expect(BRUSH_PRESETS.length).toBeGreaterThanOrEqual(16);
    const categories = new Set(BRUSH_PRESETS.map((b) => b.category));
    const builders = new Set(BRUSH_PRESETS.map((b) => b.builder));
    expect(categories).toEqual(new Set(['sketch', 'paint', 'graphic', 'nature']));
    expect(builders).toEqual(new Set(['ribbon', 'tube', 'textured-ribbon', 'scatter']));
  });

  it('maintains smooth twist-free Bishop frames across an S-curve inflection', () => {
    const pts: StrokePoint[] = Array.from({ length: 12 }, (_, i) => ({
      position: [i * 0.2, Math.sin(i * 0.6), Math.cos(i * 0.3) * 0.2],
      normal: [0, 0, 1], pressure: 0.8, tilt: [0, 0], t: i / 11,
    }));
    const frames = computeParallelTransportFrames(pts, 0.05, 0.15, 0.15);
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i].normal.dot(frames[i - 1].normal)).toBeGreaterThan(0.5);
    }
  });
});

describe('StrokeGeometryBuilder (including Review Focus #1)', () => {
  const builderBrushIds = ['tapered-ink', 'round-paint', 'soft-charcoal', 'foliage-leaves'];

  it('builds finite, valid geometry for multi-point curves across all 4 builders', () => {
    const pts: StrokePoint[] = [
      { position: [0, 0, 0], normal: [0, 1, 0], pressure: 0.4, tilt: [0, 0], t: 0 },
      { position: [0.5, 0.2, 0.1], normal: [0, 1, 0], pressure: 0.9, tilt: [0, 0], t: 0.5 },
      { position: [1.0, 0, 0.3], normal: [0, 1, 0], pressure: 0.3, tilt: [0, 0], t: 1 },
    ];
    for (const id of builderBrushIds) {
      const geo = buildStrokeGeometry(makeStroke(id, pts), getBrushPreset(id));
      assertFiniteGeometry(geo);
      expect(geo.index?.count ?? 0).toBeGreaterThan(0);
      geo.dispose();
    }
  });

  it('handles single-point taps and 2-point strokes cleanly without NaN across all 4 builders', () => {
    const singleTap: StrokePoint[] = [
      { position: [0.2, 0.3, 0.4], normal: [0, 1, 0], pressure: 0.7, tilt: [0, 0], t: 0 },
    ];
    const twoPts: StrokePoint[] = [
      { position: [0, 0, 0], normal: [0, 1, 0], pressure: 0.6, tilt: [0, 0], t: 0 },
      { position: [0.05, 0, 0], normal: [0, 1, 0], pressure: 0.6, tilt: [0, 0], t: 1 },
    ];
    for (const id of builderBrushIds) {
      const g1 = buildStrokeGeometry(makeStroke(id, singleTap), getBrushPreset(id));
      const g2 = buildStrokeGeometry(makeStroke(id, twoPts), getBrushPreset(id));
      assertFiniteGeometry(g1);
      assertFiniteGeometry(g2);
      g1.dispose();
      g2.dispose();
    }
  });

  it('updates DynamicStrokeBuffer incrementally without recreating BufferGeometry', () => {
    const buf = new DynamicStrokeBuffer();
    const initialGeo = buf.geometry;
    buf.update(makeStroke('tapered-ink', [
      { position: [0, 0, 0], normal: [0, 1, 0], pressure: 0.5, tilt: [0, 0], t: 0 },
      { position: [0.5, 0, 0], normal: [0, 1, 0], pressure: 0.8, tilt: [0, 0], t: 1 },
    ]));
    expect(buf.geometry).toBe(initialGeo);
    expect(buf.geometry.drawRange.count).toBeGreaterThan(0);
    buf.dispose();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/engine/brushes/stroke-geometry.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `BrushPresets.ts`, `ParallelTransport.ts`, and `StrokeGeometryBuilder.ts`**

- `BrushPresets.ts`: Define all 18 presets from Spec Section 5.4 (`technical-pen`, `tapered-ink`, `graphite-pencil`, `soft-charcoal`, `fine-liner`, `round-paint`, `flat-brush`, `gouache`, `watercolor`, `dry-bristle`, `impasto-oil`, `calligraphy-ribbon`, `3d-tube`, `chisel-marker`, `neon-glow`, `foliage-leaves`, `spray-splatter`, `dotted-stipple`).
- `ParallelTransport.ts`: Implement Catmull-Rom spline resampling + Bishop parallel-transport frame propagation; synthesize a small disc/dab tangent when `points.length === 1` so single-point taps render cleanly with zero NaN.
- `StrokeGeometryBuilder.ts`: Implement `ribbon` (normal-aligned + z-bias + calligraphy nib angle), `tube` (Bishop-frame oval/round/bevel cross-section + rounded end caps), `textured-ribbon` (UV arc-length tiled strip with pressure width), and `scatter` (deterministic seeded PRNG arc-length spaced oriented quads with scale/rotation/offset jitter). Implement `DynamicStrokeBuffer` reusing pre-allocated typed arrays and growing only on capacity overflow.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/engine/brushes/stroke-geometry.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/engine/brushes/BrushPresets.ts src/engine/brushes/ParallelTransport.ts src/engine/brushes/StrokeGeometryBuilder.ts tests/engine/brushes/stroke-geometry.test.ts
git commit -m "feat: implement Parametric 3D Brush Engine presets, Bishop frames, and 4 geometry builders"
```

---

### Task 4: Procedural Brush Textures & Custom GLSL Material/Pattern Shader System

**Files:**
- Create: `src/engine/brushes/BrushTextureFactory.ts`
- Create: `src/engine/brushes/StrokeMaterialFactory.ts`
- Test: `tests/engine/brushes/brush-materials.test.ts`

**Interfaces:**
- Consumes: `StrokeMaterialConfig`, `MaterialMode`, `PatternType` from `src/engine/core/types.ts`; `BrushPreset` from `src/engine/brushes/BrushPresets.ts`
- Produces:
  - `src/engine/brushes/BrushTextureFactory.ts`: `GrainTextureId = 'solid' | 'pencil' | 'charcoal' | 'gouache' | 'watercolor' | 'bristle' | 'leaf' | 'spray' | 'dot'`, `class BrushTextureFactory { getTexture(id: GrainTextureId): THREE.DataTexture; dispose(): void; }`
  - `src/engine/brushes/StrokeMaterialFactory.ts`: `PATTERN_INDEX: Record<PatternType, number>`, `class StrokeMaterialFactory { constructor(textures: BrushTextureFactory); createMaterial(config: StrokeMaterialConfig, grainId: GrainTextureId): THREE.Material; updateMaterial(material: THREE.Material, config: StrokeMaterialConfig): void; dispose(): void; }`

- [ ] **Step 1: Write the failing test in `tests/engine/brushes/brush-materials.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { BrushTextureFactory, GrainTextureId } from '../../../src/engine/brushes/BrushTextureFactory';
import { StrokeMaterialFactory, PATTERN_INDEX } from '../../../src/engine/brushes/StrokeMaterialFactory';
import { createDefaultMaterial, MaterialMode, PatternType } from '../../../src/engine/core/types';

describe('BrushTextureFactory & StrokeMaterialFactory', () => {
  it('deterministically generates non-empty RGBA DataTextures for all brush grains offline', () => {
    const tf = new BrushTextureFactory();
    const ids: GrainTextureId[] = ['solid', 'pencil', 'charcoal', 'gouache', 'watercolor', 'bristle', 'leaf', 'spray', 'dot'];
    for (const id of ids) {
      const tex = tf.getTexture(id);
      expect(tex.image.width).toBeGreaterThanOrEqual(64);
      const data = tex.image.data as Uint8Array;
      let alphaSum = 0;
      for (let i = 3; i < data.length; i += 4) alphaSum += data[i];
      expect(alphaSum).toBeGreaterThan(0);
    }
    expect(tf.getTexture('charcoal')).toBe(tf.getTexture('charcoal'));
    tf.dispose();
  });

  it('builds valid materials for all 4 Feather modes and updates procedural pattern uniforms live', () => {
    const tf = new BrushTextureFactory();
    const mf = new StrokeMaterialFactory(tf);
    const modes: MaterialMode[] = ['shaded', 'shadeless', 'glow', 'cutout'];
    const patterns: PatternType[] = ['none', 'dot', 'line', 'cross', 'terrazzo', 'stippled'];

    for (const mode of modes) {
      const mat = mf.createMaterial({ ...createDefaultMaterial(), mode, pattern: 'dot' }, 'charcoal');
      expect(mat.userData.guratUniforms).toBeDefined();
      expect(mat.userData.guratMode).toBe(mode);
      if (mode === 'cutout') expect(mat.alphaTest).toBeGreaterThan(0);
      mat.dispose();
    }

    const dynamicMat = mf.createMaterial(createDefaultMaterial(), 'solid');
    for (const pattern of patterns) {
      mf.updateMaterial(dynamicMat, {
        ...createDefaultMaterial(),
        color: '#ff5500',
        pattern,
        patternIntensity: 0.75,
        patternAngle: 1.2,
        patternContrast: 0.6,
        patternScale: 2.0,
      });
      const u = dynamicMat.userData.guratUniforms;
      expect(u.uPatternType.value).toBe(PATTERN_INDEX[pattern]);
      expect(u.uPatternIntensity.value).toBeCloseTo(0.75);
      expect(u.uPatternAngle.value).toBeCloseTo(1.2);
    }
    dynamicMat.dispose();
    mf.dispose();
    tf.dispose();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/engine/brushes/brush-materials.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `BrushTextureFactory.ts` and `StrokeMaterialFactory.ts`**

- `BrushTextureFactory.ts`: Synthesize deterministic seeded 128x128 RGBA `THREE.DataTexture` maps directly in typed arrays (works identically in browser WebGL2 and headless Node/Vitest, zero DOM Canvas dependency required) for all 9 grain textures.
- `StrokeMaterialFactory.ts`: Create `MeshStandardMaterial` (for `shaded` & `cutout`, using `onBeforeCompile` to inject analytical fragment GLSL patterns: `dot`, `line`, `cross`, `terrazzo`, `stippled` controlled by `uPatternType`, `uPatternIntensity`, `uPatternAngle`, `uPatternContrast`, `uPatternScale`) and custom unlit/emissive `ShaderMaterial` or `MeshBasicMaterial` + `onBeforeCompile` (for `shadeless` & `glow`), attaching live uniform refs at `material.userData.guratUniforms` so post-draw restyling mutates uniforms instantaneously.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/engine/brushes/brush-materials.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/engine/brushes/BrushTextureFactory.ts src/engine/brushes/StrokeMaterialFactory.ts tests/engine/brushes/brush-materials.test.ts
git commit -m "feat: add procedural brush grain textures and GLSL material/pattern shader factory"
```

---

### Task 5: 3D Guide System (Extrusion, Primitives, BVH Raycast, Boundary Clamp & Isolation)

**Files:**
- Create: `src/engine/guides/GuideGeometry.ts`
- Create: `src/engine/guides/GuideManager.ts`
- Test: `tests/engine/guides/guide-manager.test.ts`

**Interfaces:**
- Consumes: `GuideData`, `PrimitiveKind`, `StrokeData`, `Vec3` from `src/engine/core/types.ts`
- Produces:
  - `src/engine/guides/GuideGeometry.ts`: `buildExtrudedGuideGeometry(curvePoints: Vec3[], viewDirection: Vec3, depthSpan?: number): THREE.BufferGeometry`, `buildPrimitiveGuideGeometry(kind: PrimitiveKind): THREE.BufferGeometry`, `createGuideOverlayMaterial(isActive: boolean): THREE.ShaderMaterial`
  - `src/engine/guides/GuideManager.ts`: `GuideHit { position: Vec3; normal: Vec3; guideId: string | null; clamped: boolean }`, `DefaultPlaneMode = 'ground' | 'view'`, `class GuideManager { readonly root: THREE.Group; createExtrudedGuide(curvePoints: Vec3[], viewDirection: Vec3, name?: string): GuideData; createPrimitiveGuide(kind: PrimitiveKind, position: Vec3, name?: string): GuideData; getGuides(): GuideData[]; getActiveGuideId(): string | null; setActiveGuide(id: string | null): void; setDefaultPlaneMode(mode: DefaultPlaneMode): void; getDefaultPlaneMode(): DefaultPlaneMode; setGuideLock(locked: boolean): void; isGuideLockEnabled(): boolean; setIsolate(isolated: boolean): void; isIsolateEnabled(): boolean; setGuideVisible(id: string, visible: boolean): void; transformGuide(id: string, position: Vec3, rotation: Vec3, scale: Vec3): void; deleteGuide(id: string): void; raycastSurface(ray: THREE.Ray, camera: THREE.Camera, orbitTarget: THREE.Vector3, isMidStroke: boolean, startedOnGuideId: string | null): GuideHit | null; isStrokeAccessibleUnderIsolation(stroke: StrokeData, proximityEpsilon?: number): boolean; serialize(): { guides: GuideData[]; activeGuideId: string | null; defaultPlaneMode: DefaultPlaneMode; guideLock: boolean; isolate: boolean }; hydrate(data: ...): void; dispose(): void; }`

- [ ] **Step 1: Write the failing test in `tests/engine/guides/guide-manager.test.ts`**

Includes **Review Focus #2** (mid-stroke boundary clamp with zero depth jump):

```ts
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import { createDefaultMaterial, StrokeData } from '../../../src/engine/core/types';

function makeCamera(): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  cam.position.set(0, 0, 5);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld(true);
  return cam;
}

describe('GuideManager (including Review Focus #2)', () => {
  it('extrudes a drawn 3D Guide perpendicular to camera view and snaps rays onto it via BVH', () => {
    const gm = new GuideManager();
    const cam = makeCamera();
    const guide = gm.createExtrudedGuide([[-1, 0, 0], [0, 0.5, 0], [1, 0, 0]], [0, 0, -1]);
    expect(gm.getActiveGuideId()).toBe(guide.id);

    const ray = new THREE.Ray(new THREE.Vector3(0, 0.5, 5), new THREE.Vector3(0, 0, -1));
    const hit = gm.raycastSurface(ray, cam, new THREE.Vector3(), false, null);
    expect(hit).not.toBeNull();
    expect(hit!.guideId).toBe(guide.id);
    expect(hit!.clamped).toBe(false);
    gm.dispose();
  });

  it('clamps mid-stroke ray misses to nearest Sphere boundary (no depth jump)', () => {
    const gm = new GuideManager();
    const cam = makeCamera();
    const sphere = gm.createPrimitiveGuide('sphere', [0, 0, 0]);
    // Ray passes outside the unit sphere at x=2.5 while mid-stroke started on sphere
    const offRay = new THREE.Ray(new THREE.Vector3(2.5, 0, 5), new THREE.Vector3(0, 0, -1));
    const hit = gm.raycastSurface(offRay, cam, new THREE.Vector3(), true, sphere.id);
    expect(hit).not.toBeNull();
    expect(hit!.guideId).toBe(sphere.id);
    expect(hit!.clamped).toBe(true);
    const distFromCenter = Math.hypot(hit!.position[0], hit!.position[1], hit!.position[2]);
    expect(distFromCenter).toBeCloseTo(1, 1);
    gm.dispose();
  });

  it('respects Guide Lock when starting outside a bounded guide', () => {
    const gm = new GuideManager();
    const cam = makeCamera();
    gm.createPrimitiveGuide('sphere', [0, 0, 0]);
    const offRay = new THREE.Ray(new THREE.Vector3(3, 0, 5), new THREE.Vector3(0, 0, -1));

    gm.setGuideLock(false);
    const fallbackHit = gm.raycastSurface(offRay, cam, new THREE.Vector3(), false, null);
    expect(fallbackHit).not.toBeNull();
    expect(fallbackHit!.guideId).toBeNull();

    gm.setGuideLock(true);
    const blockedHit = gm.raycastSurface(offRay, cam, new THREE.Vector3(), false, null);
    expect(blockedHit).toBeNull();
    gm.dispose();
  });

  it('filters strokes via Guide Isolation using guideId OR surface proximity', () => {
    const gm = new GuideManager();
    const sphere = gm.createPrimitiveGuide('sphere', [0, 0, 0]);
    gm.setIsolate(true);

    const tagged: StrokeData = {
      id: 'a', groupId: 'g1', guideId: sphere.id, brushId: 'tapered-ink', size: 0.05,
      material: createDefaultMaterial(),
      points: [{ position: [5, 0, 0], normal: [1, 0, 0], pressure: 1, tilt: [0, 0], t: 0 }],
    };
    const touching: StrokeData = {
      id: 'b', groupId: 'g1', guideId: null, brushId: 'tapered-ink', size: 0.05,
      material: createDefaultMaterial(),
      points: [{ position: [1.02, 0, 0], normal: [1, 0, 0], pressure: 1, tilt: [0, 0], t: 0 }],
    };
    const distant: StrokeData = {
      id: 'c', groupId: 'g1', guideId: null, brushId: 'tapered-ink', size: 0.05,
      material: createDefaultMaterial(),
      points: [{ position: [4, 4, 4], normal: [0, 1, 0], pressure: 1, tilt: [0, 0], t: 0 }],
    };

    expect(gm.isStrokeAccessibleUnderIsolation(tagged, 0.15)).toBe(true);
    expect(gm.isStrokeAccessibleUnderIsolation(touching, 0.15)).toBe(true);
    expect(gm.isStrokeAccessibleUnderIsolation(distant, 0.15)).toBe(false);
    gm.dispose();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/engine/guides/guide-manager.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `GuideGeometry.ts` and `GuideManager.ts`**

- Use `three-mesh-bvh` (`MeshBVH`, `acceleratedRaycast`) on every guide mesh.
- For **mid-stroke boundary clamp**, project the ray onto the view plane passing through the guide's world center to get a query point, then call `bvh.closestPointToPoint(localQueryPoint)` on the active guide's BVH to snap smoothly onto the nearest surface/edge point and return its surface normal.
- For **Guide Isolation**, short-circuit `true` when `!isolate || !activeGuide`, return `true` if `stroke.guideId === activeGuide.id`, else test sampled stroke points against `bvh.closestPointToPoint` within `proximityEpsilon`.
- Render guide meshes with a crisp, subtle translucent isoline/grid `ShaderMaterial` (higher contrast when active, muted when inactive).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/engine/guides/guide-manager.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/engine/guides/GuideGeometry.ts src/engine/guides/GuideManager.ts tests/engine/guides/guide-manager.test.ts
git commit -m "feat: implement BVH 3D Guide system with extrusion, primitives, boundary clamp, and isolation"
```

---

### Task 6: Universal Input Engine & Stroke Stabilizer

**Files:**
- Create: `src/engine/input/StrokeStabilizer.ts`
- Create: `src/engine/input/UniversalInputManager.ts`
- Test: `tests/engine/input/universal-input.test.ts`

**Interfaces:**
- Consumes: `NavigationMode` from `src/engine/core/types.ts`
- Produces:
  - `src/engine/input/StrokeStabilizer.ts`: `class StrokeStabilizer { constructor(level?: number); setLevel(level: number): void; reset(): void; filter2D(x: number, y: number, timestampMs: number): { x: number; y: number }; computeVelocityPressure(speedPxPerSec: number, minPressure?: number, maxPressure?: number): number; }`
  - `src/engine/input/UniversalInputManager.ts`: `InputCallbacks { onDrawStart(e): void; onDrawMove(e): void; onDrawEnd(e): void; onOrbit(dx: number, dy: number): void; onPan(dx: number, dy: number): void; onZoom(delta: number): void; onUndoGesture(): void; onRedoGesture(): void; onStylusDetected?(detected: boolean): void; }`, `class UniversalInputManager { constructor(element: HTMLElement, callbacks: InputCallbacks); setNavigationMode(mode: NavigationMode): void; setTouchOrbitMode(enabled: boolean): void; isStylusMode(): boolean; handlePointerDown(e: PointerEvent): void; handlePointerMove(e: PointerEvent): void; handlePointerUp(e: PointerEvent): void; handleWheel(e: WheelEvent): void; attach(): void; detach(): void; }`

- [ ] **Step 1: Write the failing test in `tests/engine/input/universal-input.test.ts`**

Includes **Review Focus #3** (palm rejection during stylus hover/draw & 250ms cooldown):

```ts
import { describe, it, expect, vi } from 'vitest';
import { StrokeStabilizer } from '../../../src/engine/input/StrokeStabilizer';
import { UniversalInputManager } from '../../../src/engine/input/UniversalInputManager';

function makePtr(type: string, opts: Partial<PointerEvent> & { pointerType: string; pointerId: number }): PointerEvent {
  return {
    type, button: 0, buttons: 1, clientX: 100, clientY: 100, pressure: 0.5,
    tiltX: 0, tiltY: 0, shiftKey: false, ctrlKey: false, timeStamp: 1000,
    preventDefault: vi.fn(), getCoalescedEvents: () => [],
    ...opts,
  } as unknown as PointerEvent;
}

describe('StrokeStabilizer', () => {
  it('passes through at level 0 and dampens jitter at level 0.7', () => {
    const raw = new StrokeStabilizer(0);
    expect(raw.filter2D(10, 20, 100)).toEqual({ x: 10, y: 20 });

    const smooth = new StrokeStabilizer(0.7);
    smooth.filter2D(0, 0, 100);
    const out = smooth.filter2D(100, 0, 116);
    expect(out.x).toBeGreaterThan(0);
    expect(out.x).toBeLessThan(80);

    const slowP = smooth.computeVelocityPressure(50);
    const fastP = smooth.computeVelocityPressure(2500);
    expect(slowP).toBeGreaterThan(fastP);
    expect(fastP).toBeGreaterThanOrEqual(0.1);
  });
});

describe('UniversalInputManager (including Review Focus #3)', () => {
  function setup() {
    const el = document.createElement('div');
    const cbs = {
      onDrawStart: vi.fn(), onDrawMove: vi.fn(), onDrawEnd: vi.fn(),
      onOrbit: vi.fn(), onPan: vi.fn(), onZoom: vi.fn(),
      onUndoGesture: vi.fn(), onRedoGesture: vi.fn(),
    };
    const mgr = new UniversalInputManager(el, cbs);
    return { mgr, cbs };
  }

  it('routes Mouse wheel to Zoom and Trackpad 2-finger scroll to Orbit', () => {
    const { mgr, cbs } = setup();
    mgr.setNavigationMode('mouse');
    mgr.handleWheel({ deltaX: 0, deltaY: 40, ctrlKey: false, shiftKey: false, preventDefault: vi.fn() } as unknown as WheelEvent);
    expect(cbs.onZoom).toHaveBeenCalledTimes(1);
    expect(cbs.onOrbit).not.toHaveBeenCalled();

    mgr.setNavigationMode('trackpad');
    mgr.handleWheel({ deltaX: 12, deltaY: -8, ctrlKey: false, shiftKey: false, preventDefault: vi.fn() } as unknown as WheelEvent);
    expect(cbs.onOrbit).toHaveBeenCalledTimes(1);
  });

  it('rejects palm touch during pen contact and within 250ms pen-lift cooldown', () => {
    const { mgr, cbs } = setup();
    mgr.handlePointerDown(makePtr('pointerdown', { pointerType: 'pen', pointerId: 1, timeStamp: 1000 }));
    // Palm hits screen while pen is down
    mgr.handlePointerDown(makePtr('pointerdown', { pointerType: 'touch', pointerId: 2, timeStamp: 1020 }));
    mgr.handlePointerMove(makePtr('pointermove', { pointerType: 'touch', pointerId: 2, clientX: 140, timeStamp: 1040 }));
    expect(cbs.onOrbit).not.toHaveBeenCalled();
    expect(cbs.onDrawStart).toHaveBeenCalledTimes(1);

    // Pen lifts at 1100; palm touch at 1200 (within 250ms cooldown) must still be ignored
    mgr.handlePointerUp(makePtr('pointerup', { pointerType: 'pen', pointerId: 1, timeStamp: 1100 }));
    mgr.handlePointerDown(makePtr('pointerdown', { pointerType: 'touch', pointerId: 3, timeStamp: 1200 }));
    mgr.handlePointerMove(makePtr('pointermove', { pointerType: 'touch', pointerId: 3, clientX: 160, timeStamp: 1220 }));
    expect(cbs.onOrbit).not.toHaveBeenCalled();

    // After cooldown (> 1350ms), 1-finger touch orbits in Adaptive Stylus mode
    mgr.handlePointerDown(makePtr('pointerdown', { pointerType: 'touch', pointerId: 4, timeStamp: 1400 }));
    mgr.handlePointerMove(makePtr('pointermove', { pointerType: 'touch', pointerId: 4, clientX: 180, timeStamp: 1420 }));
    expect(cbs.onOrbit).toHaveBeenCalled();
  });

  it('detects 2-finger tap Undo and 3-finger tap Redo without triggering Draw', () => {
    const { mgr, cbs } = setup();
    mgr.handlePointerDown(makePtr('pointerdown', { pointerType: 'touch', pointerId: 10, timeStamp: 2000 }));
    mgr.handlePointerDown(makePtr('pointerdown', { pointerType: 'touch', pointerId: 11, clientX: 150, timeStamp: 2010 }));
    mgr.handlePointerUp(makePtr('pointerup', { pointerType: 'touch', pointerId: 10, timeStamp: 2080 }));
    mgr.handlePointerUp(makePtr('pointerup', { pointerType: 'touch', pointerId: 11, clientX: 150, timeStamp: 2090 }));
    expect(cbs.onUndoGesture).toHaveBeenCalledTimes(1);

    mgr.handlePointerDown(makePtr('pointerdown', { pointerType: 'touch', pointerId: 20, timeStamp: 3000 }));
    mgr.handlePointerDown(makePtr('pointerdown', { pointerType: 'touch', pointerId: 21, clientX: 140, timeStamp: 3010 }));
    mgr.handlePointerDown(makePtr('pointerdown', { pointerType: 'touch', pointerId: 22, clientX: 180, timeStamp: 3020 }));
    mgr.handlePointerUp(makePtr('pointerup', { pointerType: 'touch', pointerId: 20, timeStamp: 3090 }));
    mgr.handlePointerUp(makePtr('pointerup', { pointerType: 'touch', pointerId: 21, clientX: 140, timeStamp: 3095 }));
    mgr.handlePointerUp(makePtr('pointerup', { pointerType: 'touch', pointerId: 22, clientX: 180, timeStamp: 3100 }));
    expect(cbs.onRedoGesture).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/engine/input/universal-input.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `StrokeStabilizer.ts` and `UniversalInputManager.ts`**

- `StrokeStabilizer.ts`: Combine One-Euro adaptive low-pass filter (`0 < level <= 0.4`) and pulled-string EMA (`0.4 < level <= 1.0`), plus smooth velocity-to-pressure curve.
- `UniversalInputManager.ts`: Implement exact Spec Section 5.2 input matrix:
  - Explicit `mouse` vs `trackpad` wheel routing.
  - `Space` key hold for desktop orbit (`Shift+Space` pan), right-drag orbit, middle-drag pan.
  - Automatic Stylus detection (`pointerType === 'pen'`) enabling Adaptive Feather iPad mode (`1-finger Orbit`, `2-finger Pan+Pinch`) + `250ms` palm rejection cooldown after pen contact/hover.
  - Finger-only Multi-Touch (`1-finger Draw` with ~45ms multi-touch grace delay before committing Draw so 2/3-finger taps never leave stray dots, `2-finger Orbit + Pinch Zoom`, `3-finger Pan`, `2-tap Undo`, `3-tap Redo`).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/engine/input/universal-input.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/engine/input/StrokeStabilizer.ts src/engine/input/UniversalInputManager.ts tests/engine/input/universal-input.test.ts
git commit -m "feat: implement UniversalInputManager (Mouse/Trackpad/Stylus/Touch) and StrokeStabilizer"
```

---

### Task 7: Editing Tools (Draw/Shape, Erase/Vacuum, Live Mirror, Select/Clipboard, Transform & Restyle)

**Files:**
- Create: `src/engine/tools/MirrorMath.ts`
- Create: `src/engine/tools/EraseMath.ts`
- Create: `src/engine/tools/DrawShapeMath.ts`
- Create: `src/engine/tools/ToolController.ts`
- Test: `tests/engine/tools/tools.test.ts`

**Interfaces:**
- Consumes: `StrokeData`, `StrokePoint`, `MirrorPlaneConfig`, `ToolId`, `ShapeKind`, `StrokeMaterialConfig`, `Vec3` from `src/engine/core/types.ts`; `CommandHistory` from `src/engine/core/CommandHistory.ts`; `StageManager` from `src/engine/stage/StageManager.ts`; `GuideManager` from `src/engine/guides/GuideManager.ts`
- Produces:
  - `src/engine/tools/MirrorMath.ts`: `reflectPointAcrossPlane(p: Vec3, mirror: MirrorPlaneConfig): Vec3`, `reflectNormalAcrossPlane(n: Vec3, mirror: MirrorPlaneConfig): Vec3`, `createMirroredStroke(stroke: StrokeData, mirror: MirrorPlaneConfig, newId: string): StrokeData`
  - `src/engine/tools/EraseMath.ts`: `splitStrokeByEraser(stroke: StrokeData, eraserWorldPos: Vec3, radius: number): StrokeData[] | null` (returns `null` if untouched, `[]` if fully erased, or surviving segments each with `>= 2` points), `doesVacuumHitStroke(stroke: StrokeData, cursorWorldPos: Vec3, radius: number): boolean`
  - `src/engine/tools/DrawShapeMath.ts`: `generateShapeStrokePoints(kind: ShapeKind, start: Vec3, end: Vec3, normal: Vec3, projectPoint?: (worldPt: Vec3) => { position: Vec3; normal: Vec3 } | null): StrokePoint[]`
  - `src/engine/tools/ToolController.ts`: `class ToolController` managing active tool (`draw | shape | erase | vacuum | select`), selection set (`Set<string>`), clipboard (`StrokeData[]`), Live Mirror state & active-toggle symmetry, Draw/Shape commit, Erase/Vacuum (respecting Guide Isolation & Group locks), Transform delta (`move | rotate | scale` via Joystick or Gizmo), and Post-Draw Restyle (`restyleSelected(patch)`), all emitting undoable `EngineCommand`s.

- [ ] **Step 1: Write the failing test in `tests/engine/tools/tools.test.ts`**

Includes **Review Focus #4** (centerline erase splitting discarding `< 2`-point remnants + Live Mirror ON-only coupling):

```ts
import { describe, it, expect } from 'vitest';
import { splitStrokeByEraser, doesVacuumHitStroke } from '../../../src/engine/tools/EraseMath';
import { createMirroredStroke } from '../../../src/engine/tools/MirrorMath';
import { generateShapeStrokePoints } from '../../../src/engine/tools/DrawShapeMath';
import { ToolController } from '../../../src/engine/tools/ToolController';
import { CommandHistory } from '../../../src/engine/core/CommandHistory';
import { StageManager } from '../../../src/engine/stage/StageManager';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import { createDefaultMaterial, StrokeData } from '../../../src/engine/core/types';

function makeLineStroke(id: string, xStart: number, xEnd: number, steps = 10, guideId: string | null = null): StrokeData {
  return {
    id, groupId: 'g1', guideId, brushId: 'tapered-ink', size: 0.06,
    material: createDefaultMaterial(),
    points: Array.from({ length: steps }, (_, i) => {
      const t = i / (steps - 1);
      return { position: [xStart + (xEnd - xStart) * t, 0, 0], normal: [0, 1, 0], pressure: 0.8, tilt: [0, 0], t };
    }),
  };
}

describe('EraseMath, MirrorMath & DrawShapeMath (Review Focus #4)', () => {
  it('splits a stroke cleanly in the middle and discards degenerate 1-point remnants', () => {
    const line = makeLineStroke('s1', 0, 10, 11); // points at x = 0,1,2,...,10
    const split = splitStrokeByEraser(line, [5, 0, 0], 1.2); // removes x=4,5,6
    expect(split).toHaveLength(2);
    expect(split![0].points.length).toBe(4); // 0,1,2,3
    expect(split![1].points.length).toBe(4); // 7,8,9,10

    // Erasing near left endpoint leaves 1 point at x=0 -> discarded cleanly
    const nearEnd = splitStrokeByEraser(line, [2, 0, 0], 1.5); // removes 1,2,3 -> x=0 is 1-pt remnant
    expect(nearEnd).toHaveLength(1);
    expect(nearEnd![0].points[0].position[0]).toBe(4);
  });

  it('detects Vacuum hits and generates closed Circle shapes', () => {
    const line = makeLineStroke('s2', 0, 2, 5);
    expect(doesVacuumHitStroke(line, [1, 0.05, 0], 0.2)).toBe(true);
    expect(doesVacuumHitStroke(line, [1, 2, 0], 0.2)).toBe(false);

    const circlePts = generateShapeStrokePoints('circle', [0, 0, 0], [1, 0, 0], [0, 1, 0]);
    expect(circlePts.length).toBeGreaterThanOrEqual(24);
    expect(circlePts[0].position[0]).toBeCloseTo(circlePts[circlePts.length - 1].position[0], 3);
  });

  it('mirrors stroke across YZ plane cleanly', () => {
    const s = makeLineStroke('orig', 1, 3, 4);
    const m = createMirroredStroke(s, { enabled: true, axis: 'x', position: [0, 0, 0], rotation: [0, 0, 0] }, 'mir');
    expect(m.points[0].position[0]).toBeCloseTo(-1);
    expect(m.points[3].position[0]).toBeCloseTo(-3);
  });
});

describe('ToolController Live Mirror coupling, Isolation & Post-Draw Restyle', () => {
  it('commits mirrored strokes atomically when Mirror ON, and allows independent editing when Mirror OFF', () => {
    const history = new CommandHistory();
    const stage = new StageManager();
    const guides = new GuideManager();
    const strokes = new Map<string, StrokeData>();
    const tc = new ToolController({
      history, stage, guides,
      getStrokes: () => strokes,
      addStroke: (s) => strokes.set(s.id, s),
      removeStroke: (id) => strokes.delete(id),
      replaceStroke: (s) => strokes.set(s.id, s),
    });

    tc.setMirror({ enabled: true, axis: 'x', position: [0, 0, 0], rotation: [0, 0, 0] });
    const src = makeLineStroke('draw-1', 1, 3, 6);
    src.groupId = stage.getActiveGroupId();
    tc.commitDrawnStroke(src);
    expect(strokes.size).toBe(2); // original + mirror

    // Turn Mirror OFF -> vacuuming the right stroke leaves the left twin untouched
    tc.setMirror({ ...tc.getMirror(), enabled: false });
    tc.applyVacuumAt([2, 0, 0], 0.5);
    expect(strokes.size).toBe(1);

    // Undo vacuum restores both; undo draw removes both atomically
    history.undo();
    expect(strokes.size).toBe(2);
    history.undo();
    expect(strokes.size).toBe(0);
  });

  it('restyles selected strokes non-destructively and reverts cleanly on Undo', () => {
    const history = new CommandHistory();
    const stage = new StageManager();
    const guides = new GuideManager();
    const strokes = new Map<string, StrokeData>();
    const tc = new ToolController({
      history, stage, guides,
      getStrokes: () => strokes,
      addStroke: (s) => strokes.set(s.id, s),
      removeStroke: (id) => strokes.delete(id),
      replaceStroke: (s) => strokes.set(s.id, s),
    });

    const s = makeLineStroke('r1', 0, 2, 4);
    s.groupId = stage.getActiveGroupId();
    tc.commitDrawnStroke(s);
    tc.setSelection([s.id]);
    tc.restyleSelected({ brushId: 'soft-charcoal', materialPatch: { color: '#2244ff', pattern: 'terrazzo' } });
    expect(strokes.get(s.id)!.brushId).toBe('soft-charcoal');
    expect(strokes.get(s.id)!.material.pattern).toBe('terrazzo');

    history.undo();
    expect(strokes.get(s.id)!.brushId).toBe('tapered-ink');
    expect(strokes.get(s.id)!.material.pattern).toBe('none');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/engine/tools/tools.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `MirrorMath.ts`, `EraseMath.ts`, `DrawShapeMath.ts`, and `ToolController.ts`**

- `EraseMath.ts`: Test point-to-segment distance along stroke centerline; break into contiguous runs of surviving points; drop any run with `< 2` points; renormalize `t` (`0..1`) on surviving sub-strokes.
- `ToolController.ts`: Enforce `stage.isGroupEditable(stroke.groupId)` and `guides.isStrokeAccessibleUnderIsolation(stroke)` on Erase, Vacuum, and Select; mirror Draw/Erase/Vacuum/Transform across active mirror plane strictly when `mirror.enabled === true`; implement Copy/Paste/Duplicate, Select Group, Transform delta (`move`, `rotate`, `scale`), and Post-Draw Restyle as undoable commands.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/engine/tools/tools.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/engine/tools/ tests/engine/tools/tools.test.ts
git commit -m "feat: implement DrawShape, Erase/Vacuum, Live Mirror, Select/Clipboard, Transform, and Restyle tools"
```

---

### Task 8: CameraRig, Scene Exporters (PNG/JPG + GLB/GLTF) & GuratEngine Facade

**Files:**
- Create: `src/engine/core/CameraRig.ts`
- Create: `src/engine/export/SceneExporter.ts`
- Create: `src/engine/core/GuratEngine.ts`
- Test: `tests/engine/core/camera-and-export.test.ts`

**Interfaces:**
- Consumes: All modules from Tasks 1–7 (`types`, `EventBus`, `CommandHistory`, `StageManager`, `BrushPresets`, `StrokeGeometryBuilder`, `BrushTextureFactory`, `StrokeMaterialFactory`, `GuideManager`, `StrokeStabilizer`, `UniversalInputManager`, `ToolController`)
- Produces:
  - `src/engine/core/CameraRig.ts`: `ViewPreset = 'home' | 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom'`, `class CameraRig { readonly camera: THREE.PerspectiveCamera; orbit(dx: number, dy: number): void; pan(dx: number, dy: number): void; zoom(delta: number): void; snapToView(preset: ViewPreset): void; resize(width: number, height: number): void; update(dt: number): void; getState(): CameraState; setState(state: CameraState): void; }`
  - `src/engine/export/SceneExporter.ts`: `exportSceneToGLB(strokes: StrokeData[], groups: GroupData[], getMesh: (id: string) => THREE.Mesh | undefined): Promise<ArrayBuffer>`, `exportCanvasToImage(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, opts: { format: 'png' | 'jpeg'; scale: 1 | 2 | 4; transparentBackground: boolean; hideObjects: THREE.Object3D[] }): string`
  - `src/engine/core/GuratEngine.ts`: `EngineSnapshot` (all lightweight reactive UI state), `class GuratEngine { constructor(container: HTMLElement); readonly events: EventBus<GuratEngineEvents>; getSnapshot(): EngineSnapshot; setTool(tool: ToolId): void; setShapeKind(kind: ShapeKind): void; setBrush(brushId: string): void; setBrushSize(size: number): void; setBrushOpacity(opacity: number): void; setStabilization(level: number): void; setPressureEnabled(enabled: boolean): void; setMaterialConfig(patch: Partial<StrokeMaterialConfig>): void; restyleSelected(...): void; setMirror(patch: Partial<MirrorPlaneConfig>): void; setNavigationMode(mode: NavigationMode): void; setTouchOrbitMode(enabled: boolean): void; ... (guide, stage, clipboard, transform joystick, undo/redo, export, serializeProject, hydrateProject, captureThumbnail, dispose) }`

- [ ] **Step 1: Write the failing test in `tests/engine/core/camera-and-export.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { CameraRig } from '../../../src/engine/core/CameraRig';
import { exportSceneToGLB } from '../../../src/engine/export/SceneExporter';
import { buildStrokeGeometry } from '../../../src/engine/brushes/StrokeGeometryBuilder';
import { createDefaultMaterial, createDefaultProject, StrokeData } from '../../../src/engine/core/types';

describe('CameraRig', () => {
  it('clamps polar angle (no gimbal flip) and zoom distance, and snaps to orthographic-like view presets', () => {
    const rig = new CameraRig(16 / 9);
    rig.orbit(0, 10000);
    rig.update(1);
    expect(rig.camera.position.y).toBeLessThan(rig.getState().distance + 0.01);
    rig.zoom(-100000);
    rig.update(1);
    expect(rig.getState().distance).toBeGreaterThanOrEqual(0.5);

    rig.snapToView('top');
    rig.update(1);
    expect(rig.camera.position.y).toBeGreaterThan(1);
  });
});

describe('SceneExporter (GLB)', () => {
  it('bakes visible ribbon and tube strokes into a valid binary GLB file', async () => {
    const project = createDefaultProject('p1');
    const gId = project.groups[0].id;
    const stroke: StrokeData = {
      id: 'st-1', groupId: gId, guideId: null, brushId: 'round-paint', size: 0.08,
      material: { ...createDefaultMaterial(), color: '#e63946' },
      points: [
        { position: [0, 0, 0], normal: [0, 1, 0], pressure: 0.7, tilt: [0, 0], t: 0 },
        { position: [1, 0.5, 0], normal: [0, 1, 0], pressure: 0.9, tilt: [0, 0], t: 1 },
      ],
    };
    const mesh = new THREE.Mesh(
      buildStrokeGeometry(stroke),
      new THREE.MeshStandardMaterial({ color: '#e63946' })
    );
    const glb = await exportSceneToGLB([stroke], project.groups, (id) => (id === 'st-1' ? mesh : undefined));
    const header = new DataView(glb).getUint32(0, true);
    expect(header).toBe(0x46546c67); // "glTF" magic bytes
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/engine/core/camera-and-export.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `CameraRig.ts`, `SceneExporter.ts`, and `GuratEngine.ts`**

- `CameraRig.ts`: Spherical coordinate camera with exponential damping, polar clamp `[0.04, PI - 0.04]`, zoom clamp `[0.5, 80]`, and smooth view-cube presets.
- `SceneExporter.ts`: Bake visible strokes/groups via `three/examples/jsm/exporters/GLTFExporter.js` (converting custom shader materials cleanly into standard `MeshStandardMaterial` / unlit PBR materials so Blender/Unity read colors/emissive/opacity cleanly), and implement high-res PNG/JPG export temporarily hiding guides/grid/mirror overlays.
- `GuratEngine.ts`: Wire `WebGLRenderer` (antialias, `preserveDrawingBuffer: false` with explicit render before snapshot), 3-point studio light rig + soft shadows + subtle ground grid + mirror plane overlay, `DynamicStrokeBuffer` live preview (including live mirrored preview when `mirror.enabled`), `ResizeObserver`, and throttled snapshot emissions to `EventBus`.

- [ ] **Step 4: Run test & typecheck to verify pass**

Run: `npx vitest run tests/engine/core/camera-and-export.test.ts && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/engine/core/CameraRig.ts src/engine/export/SceneExporter.ts src/engine/core/GuratEngine.ts tests/engine/core/camera-and-export.test.ts
git commit -m "feat: implement CameraRig, GLB/PNG SceneExporter, and GuratEngine facade"
```

---

### Task 9: Local-First Storage (`GuratSerializer` + `ProjectStore` IndexedDB & File Access)

**Files:**
- Create: `src/storage/GuratSerializer.ts`
- Create: `src/storage/ProjectStore.ts`
- Test: `tests/storage/storage.test.ts`

**Interfaces:**
- Consumes: `GuratProject`, `createDefaultProject` from `src/engine/core/types.ts`
- Produces:
  - `src/storage/GuratSerializer.ts`: `SerializeResult`, `DeserializeResult = { ok: true; project: GuratProject } | { ok: false; error: string }`, `serializeGuratProject(project: GuratProject): string`, `deserializeGuratProject(json: string): DeserializeResult`
  - `src/storage/ProjectStore.ts`: `ProjectSummary { id: string; name: string; updatedAt: number; thumbnailDataUrl: string | null }`, `class ProjectStore { listProjects(): Promise<ProjectSummary[]>; loadProject(id: string): Promise<GuratProject | null>; saveProject(project: GuratProject, thumbnailDataUrl?: string | null): Promise<void>; deleteProject(id: string): Promise<void>; duplicateProject(id: string): Promise<GuratProject | null>; scheduleAutoSave(getProject: () => GuratProject, getThumb: () => string | null, delayMs?: number): void; flushAutoSave(): Promise<void>; saveProjectToDisk(project: GuratProject): Promise<boolean>; openProjectFromDisk(): Promise<DeserializeResult | null>; }`

- [ ] **Step 1: Write the failing test in `tests/storage/storage.test.ts`**

Includes **Review Focus #5** (corrupted/truncated `.gurat` error safety & forward-compatible future fields):

```ts
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { serializeGuratProject, deserializeGuratProject } from '../../src/storage/GuratSerializer';
import { ProjectStore } from '../../src/storage/ProjectStore';
import { createDefaultMaterial, createDefaultProject } from '../../src/engine/core/types';

describe('GuratSerializer (including Review Focus #5)', () => {
  it('round-trips projects with 4-decimal numeric compaction and preserves forward-compatible fields', () => {
    const proj = createDefaultProject('p-100', 'Chair Concept');
    proj.strokes.push({
      id: 'st-1', groupId: proj.groups[0].id, guideId: null, brushId: 'gouache', size: 0.123456,
      material: { ...createDefaultMaterial(), color: '#112233', pattern: 'cross' },
      points: [{ position: [1.123456, -2.987654, 0.00014], normal: [0, 1, 0], pressure: 0.77777, tilt: [0, 0], t: 0 }],
    });
    const raw = serializeGuratProject(proj);
    // Inject a future Phase 2 field into JSON before deserializing
    const withFuture = JSON.parse(raw);
    withFuture.futurePhase2Meta = { loftCount: 3 };
    const res = deserializeGuratProject(JSON.stringify(withFuture));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.project.strokes[0].points[0].position[0]).toBeCloseTo(1.1235, 4);
      expect(res.project.strokes[0].material.pattern).toBe('cross');
    }
  });

  it('returns structured error without throwing on corrupt or truncated .gurat files', () => {
    expect(deserializeGuratProject('{bad json').ok).toBe(false);
    expect(deserializeGuratProject(JSON.stringify({ app: 'other', schemaVersion: 1 })).ok).toBe(false);
    expect(deserializeGuratProject(JSON.stringify({ app: 'gurat', schemaVersion: 99 })).ok).toBe(false);
  });
});

describe('ProjectStore (IndexedDB local-first)', () => {
  it('saves, lists, loads, duplicates, deletes, and flushes debounced auto-saves', async () => {
    const store = new ProjectStore();
    const p = createDefaultProject('local-1', 'My 3D Sketch');
    await store.saveProject(p, 'data:image/png;base64,AAA');

    const list = await store.listProjects();
    expect(list.some((item) => item.id === 'local-1')).toBe(true);

    const loaded = await store.loadProject('local-1');
    expect(loaded?.name).toBe('My 3D Sketch');

    const dup = await store.duplicateProject('local-1');
    expect(dup).not.toBeNull();
    expect(dup!.id).not.toBe('local-1');

    let updated = { ...p, name: 'AutoSaved Name' };
    store.scheduleAutoSave(() => updated, () => null, 1500);
    await store.flushAutoSave();
    const afterFlush = await store.loadProject('local-1');
    expect(afterFlush?.name).toBe('AutoSaved Name');

    await store.deleteProject('local-1');
    await store.deleteProject(dup!.id);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/storage/storage.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `GuratSerializer.ts` and `ProjectStore.ts`**

- `GuratSerializer.ts`: Round floats to 4 decimals (`Math.round(n * 1e4) / 1e4`), validate `app === 'gurat'`, `schemaVersion === 1`, array shapes, and safely hydrate missing optional fields with defaults while ignoring unknown future properties.
- `ProjectStore.ts`: Clean IndexedDB wrapper (`gurat-db`, object store `projects`), debounced `1500ms` auto-save timer with `flushAutoSave()`, and File System Access API (`showSaveFilePicker`/`showOpenFilePicker`) with seamless Blob download / `<input type="file" accept=".gurat,.json">` fallback.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/storage/storage.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/storage/ tests/storage/storage.test.ts
git commit -m "feat: add local-first IndexedDB ProjectStore and versioned .gurat serializer"
```

---

### Task 10: Minimalist Feather-Inspired UI Shell & Zustand Bridge

**Files:**
- Create: `src/ui/store/useGuratStore.ts`
- Create: `src/ui/components/ViewportCanvas.tsx`
- Create: `src/ui/components/TopBar.tsx`
- Create: `src/ui/components/BrushSidebar.tsx`
- Create: `src/ui/components/BrushLibraryPopover.tsx`
- Create: `src/ui/components/ColorMaterialPopover.tsx`
- Create: `src/ui/components/BottomContextDock.tsx`
- Create: `src/ui/components/StageDrawer.tsx`
- Create: `src/ui/components/CameraCubeWidget.tsx`
- Test: `tests/ui/studio-hud.test.tsx`

**Interfaces:**
- Consumes: `GuratEngine`, `EngineSnapshot` from `src/engine/core/GuratEngine.ts`; `BRUSH_PRESETS` from `src/engine/brushes/BrushPresets.ts`; `ENVIRONMENT_PRESETS` from `src/engine/stage/StageManager.ts`
- Produces:
  - `src/ui/store/useGuratStore.ts`: `useGuratStore` binding `engine: GuratEngine | null`, `snapshot: EngineSnapshot`, UI popover state (`openPopover: 'none' | 'brush' | 'color' | 'primitives' | 'saved-guides'`), `stageOpen: boolean`, `theme: ThemeMode`, `attachEngine(engine: GuratEngine): () => void`
  - All minimalist Feather-inspired HUD components adhering to Spec Section 5.8 layout (Top-left Project/Save/Export, Top-right Tool Pill Bar, Left Brush Sidebar + Undo/Redo, Bottom-center Dynamic 3D Guide Bar / 2D-3D Transform Joystick, Right collapsible Stage Drawer with Groups & Environment only, Bottom-right Camera Cube, auto-dismissing popovers on draw start).

- [ ] **Step 1: Write the failing test in `tests/ui/studio-hud.test.tsx`**

```tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TopBar } from '../../src/ui/components/TopBar';
import { BrushSidebar } from '../../src/ui/components/BrushSidebar';
import { StageDrawer } from '../../src/ui/components/StageDrawer';
import { useGuratStore } from '../../src/ui/store/useGuratStore';

describe('Minimalist Studio HUD', () => {
  it('toggles Erase -> Vacuum on second click and dispatches tool change to engine', () => {
    const setTool = vi.fn();
    useGuratStore.setState({
      engine: { setTool } as never,
      snapshot: { ...useGuratStore.getState().snapshot, activeTool: 'draw' },
    });

    render(<TopBar onOpenGallery={vi.fn()} onOpenExport={vi.fn()} onQuickSave={vi.fn()} />);
    const eraseBtn = screen.getByRole('button', { name: /erase/i });
    fireEvent.click(eraseBtn);
    expect(setTool).toHaveBeenLastCalledWith('erase');

    useGuratStore.setState({
      snapshot: { ...useGuratStore.getState().snapshot, activeTool: 'erase' },
    });
    fireEvent.click(eraseBtn);
    expect(setTool).toHaveBeenLastCalledWith('vacuum');
  });

  it('opens Brush Library and Color/Material popovers from BrushSidebar and hides Resource tab in StageDrawer', () => {
    render(
      <>
        <BrushSidebar />
        <StageDrawer />
      </>
    );
    fireEvent.click(screen.getByRole('button', { name: /brush library/i }));
    expect(screen.getByText(/Tapered Ink/i)).toBeTruthy();

    useGuratStore.setState({ stageOpen: true });
    expect(screen.queryByRole('tab', { name: /resource/i })).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/studio-hud.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `useGuratStore.ts` and all 8 HUD components**

- Design tokens in `src/index.css`: Neutral Light Studio default (`#f4f5f7` canvas chrome, `rgba(255,255,255,0.78)` translucent `backdrop-blur-md` floating pills, crisp hairline borders, monochrome Lucide icons, active dark-slate accent) and 1-click Dark Studio mode (`data-theme="dark"`).
- `BottomContextDock.tsx`: Shows 3D Guide controls (`Draw 3D Guide`, `Primitives` popover, `Ground/View Plane`, `Saved Guides` popover, `Guide Lock`, `Isolate`) by default; smoothly switches to Feather's interactive **2D/3D Transform Joystick** (Move/Rotate/Scale mode switch, draggable joystick puck, Z-depth slider, optional 3D Gizmo toggle, Copy/Duplicate/Delete) whenever strokes or a guide are selected; includes touch 1-finger Orbit quick-toggle pill.
- Auto-dismiss any open popover when `engine.events` emits `strokeStart`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ui/studio-hud.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/ src/index.css tests/ui/studio-hud.test.tsx
git commit -m "feat: build minimalist Feather-inspired UI shell, popovers, Transform Joystick, and Stage drawer"
```

---

### Task 11: Local Project Gallery, Export Modal, App Assembly & End-to-End Verification

**Files:**
- Create: `src/ui/components/ProjectGalleryModal.tsx`
- Create: `src/ui/components/ExportModal.tsx`
- Create: `src/App.tsx`
- Modify: `src/main.tsx`
- Test: `tests/ui/gallery-and-export.test.tsx`

**Interfaces:**
- Consumes: `ProjectStore` from `src/storage/ProjectStore.ts`; `useGuratStore` and all HUD components from Task 10
- Produces: Complete runnable Gurat Phase 1 web app with automatic last-project restore from IndexedDB, Local Project Gallery, `.gurat` save/open, PNG/JPG & GLB export, keyboard shortcuts, and `visibilitychange`/`pagehide` auto-save flush.

- [ ] **Step 1: Write the failing test in `tests/ui/gallery-and-export.test.tsx`**

```tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ProjectGalleryModal } from '../../src/ui/components/ProjectGalleryModal';
import { ExportModal } from '../../src/ui/components/ExportModal';

describe('ProjectGalleryModal & ExportModal', () => {
  it('renders local saved sketches and triggers New Sketch & Open callbacks', () => {
    const onNew = vi.fn();
    const onOpen = vi.fn();
    render(
      <ProjectGalleryModal
        open
        projects={[{ id: 'p1', name: 'Head Study', updatedAt: Date.now(), thumbnailDataUrl: null }]}
        activeProjectId="p1"
        onClose={vi.fn()}
        onNewSketch={onNew}
        onOpenProject={onOpen}
        onDuplicateProject={vi.fn()}
        onDeleteProject={vi.fn()}
        onImportFile={vi.fn()}
      />
    );
    expect(screen.getByText('Head Study')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /new sketch/i }));
    expect(onNew).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Head Study'));
    expect(onOpen).toHaveBeenCalledWith('p1');
  });

  it('triggers PNG, GLB, and .gurat export actions from ExportModal', () => {
    const onExportImage = vi.fn();
    const onExportGLB = vi.fn();
    const onSaveGurat = vi.fn();
    render(
      <ExportModal
        open
        onClose={vi.fn()}
        onExportImage={onExportImage}
        onExportGLB={onExportGLB}
        onSaveGurat={onSaveGurat}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /export glb/i }));
    expect(onExportGLB).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /save \.gurat/i }));
    expect(onSaveGurat).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/gallery-and-export.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `ProjectGalleryModal.tsx`, `ExportModal.tsx`, `App.tsx`, and wire `main.tsx`**

- On startup in `App.tsx`, restore the most recently edited project from `ProjectStore` (or create a fresh default sketch with a clean starter plane/canvas), attach global keyboard shortcuts (`B`, `E`, `V`, `S`, `G`, `M`, `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`, `Ctrl/Cmd+S`, `Delete`), subscribe to `engine.events` `mutated` for 1.5s debounced IndexedDB auto-save, and register `visibilitychange` + `pagehide` flush listeners.

- [ ] **Step 4: Run full verification suite (tests, typecheck, production build)**

Run: `npx vitest run && npx tsc --noEmit && npm run build`
Expected: All unit & UI tests PASS, 0 TypeScript errors, clean production Vite build in `dist/`.

- [ ] **Step 5: Visual & interactive browser smoke verification**

Start the local Vite dev server (`npm run dev`), inspect the running Gurat studio in a browser to verify: Light/Dark minimalist HUD, Draw 3D Guide curved sheet extrusion, smooth brush strokes across multiple presets & patterns, Live Mirror, Erase/Vacuum, Transform Joystick, Stage Groups, and local IndexedDB reload persistence.

- [ ] **Step 6: Commit**

```bash
git add src/ tests/
git commit -m "feat: wire ProjectGalleryModal, ExportModal, App assembly, and verify Phase 1 build"
```
