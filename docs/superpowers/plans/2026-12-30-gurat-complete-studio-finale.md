# Gurat Complete Studio Finale (Wave 2B + Phase 3) Implementation Plan

> **For agentic workers:** Execute task-by-task with TDD, independent per-task review, strict TypeScript, zero regressions against all 200 existing tests, and antislop + impeccable craft discipline.

**Goal:** Implement 100% of all remaining Gurat roadmap features across Wave 2B and Phase 3 — **3D Liquify** (`Push`/`Pinch`/`Comb`), **Placeable 3D Point/Spot Lights + Ground Pools**, **Hinged Pivots + per-Bookmark Hinge Animation**, **RGB X/Y/Z D-Pad + Rotation Dial + One-Tap Flip X/Y + Kitbash Toast**, **Loft (with Tension slider) + Bend/Revolve 3D Guides + Reference Import (2D Images & 3D GLB/OBJ Models in Stage Resource Tab)**, and **Airbreath Depth-of-Field + Pixelation + WebM Sequence/Turntable Video Export** — polished to antislop & impeccable craft standards and verified live in a real browser.

**Specs:**
- [Phase 1 Core Studio Design](../specs/2026-12-29-gurat-3d-sketching-design.md)
- [Phase 2 Hybrid Studio Design](../specs/2026-12-29-gurat-phase2-hybrid-studio-design.md)

## Global Constraints
- Client-only browser runtime (WebGL2 via Three.js, IndexedDB, Pointer Events API, MediaRecorder); zero backend, zero login, zero external CDN dependencies.
- Backward-compatible `.gurat` storage: accept `schemaVersion` `1`, `2`, and `3` seamlessly (auto-upgrading to v3 with zero data loss), preserving 4-decimal numeric rounding.
- Zero-overhead post-processing bypass: whenever `bloomEnabled`, `paperGrainEnabled`, `dofEnabled`, and `pixelateEnabled` are all `false`, render directly via `renderer.render(scene, camera)`.
- Anti-Slop & Impeccable Craft Floor:
  - **Zero em dashes (`—`)** in any user-facing UI copy.
  - **WCAG AA contrast** (`>= 4.5:1` normal text, `>= 3:1` large text/controls) across BOTH Light Studio and Dark Studio themes.
  - **`cursor: pointer`** on enabled interactive elements, **`cursor: not-allowed`** on disabled controls, visible keyboard focus indicators (`:focus-visible`), `prefers-reduced-motion: reduce` support, and `>= 40px` (`min-h-10 min-w-10`) touch hit targets.
  - **Real empty, loading, and error states** on Resource Import, Lighting, Liquify, Bookmarks, and Video Export — zero placebo or dead buttons.
  - **Zero React re-renders per pointer-move frame** during drawing, liquify sculpting, or bookmark/turntable playback.

## Tasks Overview
1. **Task 1: Schema v3 & Advanced 3D Guides (`Loft`, `Bend/Revolve`, `Reference Image` & `Imported 3D Mesh`)**
   - Upgrade `types.ts` + `GuratSerializer.ts` (v1/v2→v3, adding `EnvironmentConfig.pixelateEnabled/pixelateSize`, `GuideData` loft curves/tension, bend/revolve params, reference image dataUrl/aspect/opacity, imported mesh serialized geometry/metadata).
   - Create `src/engine/guides/LoftGuideBuilder.ts` (multi-curve Catmull-Rom/Hermite loft surface with `tension: 0..1` + curve lathe revolve + cylindrical bend deformation) and `src/engine/guides/ReferenceLoader.ts` (2D image plane loader + `GLTFLoader`/`OBJLoader` merged BVH-ready mesh extractor).
   - Extend `GuideManager.ts` to create, update (live tension/bend/opacity), BVH-raycast, serialize, and dispose `'loft'`, `'bent'`, `'reference-image'`, and `'imported-mesh'` guides.
2. **Task 2: 3D Liquify (`Push`, `Pinch`, `Comb`) & Selection `Flip X / Flip Y`**
   - Create `src/engine/tools/LiquifyMath.ts` (smooth cubic falloff 3D `Push`, `Pinch`, and Laplacian/tangent `Comb` deformation on `StrokePoint[]` and `FillPolygonData` contours, supporting canvas-local & world space + Live Mirror reflection).
   - Extend `ToolController.ts` with `beginLiquifySession()`, `applyLiquifyStep(...)`, `commitLiquifySession()`, `cancelLiquifySession()`, and `flipSelected('x' | 'y')` (mirroring around selection centroid as 1 atomic Undo command).
3. **Task 3: Placeable 3D Point/Spot Lights & Ground Light Pools (`LightManager`)**
   - Create `src/engine/rendering/LightManager.ts` managing `SceneLightData[]`, real Three.js `PointLight`/`SpotLight`, glowing light gizmo markers (tagged as overlay), and soft radial ground pool shader discs (`castGroundPool`), with raycast picking, transform, CRUD, `serialize()`/`hydrate()`, and clean `dispose()`.
4. **Task 4: Hinged Pivots (`CanvasPlaneManager` + `BookmarkSequencer`)**
   - Wire `HingeConfig` inside `CanvasPlaneManager.ts` (real pivot-offset `hingeGroup` rotation around local `(pivot, axis)` by `angle`, 1-click edge presets `left | right | top | bottom`, clean `worldToCanvasLocal` / `canvasLocalToWorld` / `raycastActiveCanvas` / `pickCanvasAtRay` accuracy at any hinge angle!).
   - Extend `BookmarkSequencer.ts` to capture & smoothly interpolate `hingeAngles` across bookmarks during flythrough playback (with transient preview + clean reset).
5. **Task 5: Airbreath `Depth of Field` + `Pixelation` & `VideoExporter` (WebM Sequence & 360° Turntable)**
   - Extend `PostProcessingPipeline.ts` with real depth-aware **Depth of Field** (bokeh blur driven by `dofFocus` & `dofAperture`) and crisp **Pixelation** pass (`pixelateEnabled`, `pixelateSize: 2..16`), maintaining zero-overhead bypass when all 4 effects are OFF and preserving sRGB color parity.
   - Create `src/engine/export/VideoExporter.ts` recording smooth automated **Bookmark Sequence** or **360° Turntable** WebM video directly from the WebGL canvas (`canvas.captureStream` + `MediaRecorder`), with progress callbacks, cancellation, and clean error reporting when unsupported.
6. **Task 6: `GuratEngine` Finale Integration & `SceneExporter` Sync**
   - Wire `Loft`, `Bend/Revolve`, `Reference Image` & `3D Model` import, `Liquify` live drag + 3D sphere brush cursor, `LightManager` (persisted in `project.lights` & selectable/transformable!), `Hinge` controls + bookmark hinge interpolation, `Flip X/Y`, `DoF`/`Pixelation`, and `VideoExporter` into `GuratEngine.ts` + `EngineSnapshot`.
7. **Task 7: Impeccable Wave 2B + Phase 3 Studio UI & Antislop Polish**
   - Update `BottomContextDock.tsx`: `Transform | Liquify` segmented bar (`Push`/`Pinch`/`Comb` + Radius/Strength), switchable `Joystick | RGB D-Pad | Dial` spatial pad, one-tap `Flip X` / `Flip Y`, **Loft** (with live Tension slider) & **Bend** guide actions, and **Kitbash Copy-Stamp Toast** (`"N curves copied"`).
   - Update `StageDrawer.tsx`: unlock **Resources** tab (2D blueprint image & 3D GLB/OBJ reference import with empty/loading/error states & opacity sliders), add **Lights** manager in `Back`/`Lighting` tab (add Point/Spot light, color, intensity, distance, ground pool toggle, select to move), add **Depth of Field** & **Pixelation** controls.
   - Update `CanvasesRail.tsx`: add **Hinge Pivot** controls (edge presets + `0°–180°` open/close slider) inside canvas settings/layers panel.
   - Update `ExportModal.tsx` & `App.tsx`: add **Video Export** section (`Bookmark Flythrough` / `360° Turntable` WebM recording with progress/cancel/error states), wire `L` shortcut for Liquify, add `prefers-reduced-motion` + `cursor: pointer`/`not-allowed` + focus ring polish in `src/index.css`, and audit zero em dashes across all UI copy.
8. **Task 8: Full Test Suite, Live Browser QA (`agent-browser`), Merge to `main`, GitHub Push & Cloudflare Pages Deploy**
   - Verify `npx vitest run`, `npx tsc --noEmit`, `npm run build`.
   - Start local preview server, inspect live app in `agent-browser` across Desktop Light, Desktop Dark, and Mobile (`390×844`) — click through tools, modals, Stage tabs, Canvases, Bookmarks, Lighting, Export — verify ZERO console errors and ZERO WebGL errors, and inspect screenshots.
   - Merge to `main`, verify on `main`, clean up worktree, push to `origin/main`, and deploy to `https://gurat.pages.dev/`.
