# Gurat Ergonomic Studio Redesign (Approach A: L-Dock + Settings + Surface Textures & Templates)

- **Date:** 2026-12-30
- **Status:** Approved by user (`Approach A`, Option 1 — no permanent bottom bar)
- **Design Read (`antislop` + `impeccable`):** Operate + Experience 3D sketching studio with quiet neutral Light/Dark Studio chrome, dial **ENERGY 1 / RHYTHM 1 / MOTION 2**.

## 1. Intent & Goals
1. **Eliminate edge scatter & permanent bottom bar clutter:** Remove the wide permanent 12-item bottom dock and floating top-left `Canvases` card. Concentrate high-frequency drawing & tool controls in an **Ergonomic L-Dock** (Left rail + Left-Top bar for right-handed artists) so the left hand taps settings while the right hand draws unimpeded.
2. **True Right-Handed & Left-Handed (Kidal) support:** Mirror the entire primary rail, anchored popovers, 3D Navigation Gizmo, Bookmarks pill, and Stage Drawer cleanly from one setting, persisted in `localStorage`.
3. **Centralized App Settings & clean `☰` / `⋮` menus:** Consolidate every app preference (Workspace, Drawing, Canvas & Textures, Shortcuts) inside a dedicated `SettingsModal`, with quick-access Dark/Light toggle and overflow menu (`⋮`) in `TopBar`.
4. **Canvas Surface Textures & Starter 3D Templates:** Extend the procedural WebGL surface pass with 6 real GPU-rendered surface textures (`smooth`, `watercolor`, `sketchbook`, `canvas-weave`, `blueprint`, `dot-grid`) plus 4 Starter 3D Scene Templates (`blank-3d`, `sketchbook-studio`, `isometric-room`, `shadow-box-stage`) persisted cleanly in `.gurat` v3.

## 2. Non-Goals
- Do not break or remove any existing Phase 1 / Wave 2A / Wave 2B / Phase 3 engine capabilities (18 brushes, 3D Guides, Loft/Bend/Revolve, Liquify, Practical Lights, Hinged Canvases, DoF/Pixelation, WebM export, Drag Select, Blender 3D Gizmo).
- Do not introduce login/cloud accounts (strictly local-first IndexedDB + `localStorage`).

## 3. Approaches Considered
- **Approach A (Selected): Ergonomic L-Dock (`54px` slim rail + compact top bar + contextual-only bottom dock + Settings modal).** Keeps maximum open 3D canvas area across 1440px, 1280px, and 390px mobile while keeping all drawing/tool/plane/guide controls within single-hand reach and mirrorable for left-handed users.
- **Approach B (Rejected): Double-column left rail (`~112px`).** Eats too much horizontal width on 1280px laptops and 390px mobile viewports.

## 4. Technical Architecture
1. **Engine & Persistence (`types.ts`, `StageManager.ts`, `GuratSerializer.ts`, `PostProcessingPipeline.ts`, `GuratEngine.ts`, `StarterTemplates.ts`):**
   - Add `SurfaceTextureId = 'smooth' | 'watercolor' | 'sketchbook' | 'canvas-weave' | 'blueprint' | 'dot-grid'` to `EnvironmentConfig` (`surfaceTexture: SurfaceTextureId`, backward-compatible default `'smooth'`; maps legacy `paperGrainEnabled: true` with no `surfaceTexture` cleanly to `'sketchbook'`).
   - Extend `PAPER_GRAIN_SHADER` in `PostProcessingPipeline.ts` with `uTextureType` (`0..5`) rendering real procedural cotton watercolor tooth, sketchbook fiber, linen canvas cross-weave, architectural blueprint sub-grid, and bullet-journal dot grid in sRGB parity (and zero-overhead bypass when `smooth` + other passes off).
   - Create `src/engine/core/StarterTemplates.ts` defining 4 starter templates (`blank-3d`, `sketchbook-studio`, `isometric-room`, `shadow-box-stage`) producing valid `GuratProject` v3 instances.
2. **Store & Persistent User Preferences (`useGuratStore.ts`):**
   - Add `Handedness = 'right' | 'left'`, `handedness`, `syncBackdropWithTheme`, `settingsOpen`, `settingsTab: 'workspace' | 'drawing' | 'canvas' | 'shortcuts'`.
   - Persist `{ theme, handedness, syncBackdropWithTheme }` in `localStorage` (`gurat-ui-prefs-v1`).
   - When `setTheme(next)` or `toggleTheme()` runs with `syncBackdropWithTheme === true`, automatically sync the active 3D scene backdrop between `paper-white` (Light) and `dark-slate` (Dark) when the current preset is one of the built-in studio presets!
3. **Ergonomic HUD Components:**
   - `TopBar.tsx`: Left-aligned `[☰ Menu (dropdown: Projects, New from Template, Save, Export, Settings)]`, `[Undo | Redo]`, and `[Draw | Shape | Fill | Erase/Vacuum | Select | Liquify]`; Right-aligned `[Light/Dark toggle]`, `[Stage/Layers]`, and `[⋮ More (Clipboard, Mirror, Focal Length mm, Context Fade, Bookmarks, Settings)]`. Mirrors left/right cleanly when `handedness === 'left'`.
   - `BrushSidebar.tsx`: Slim `54px` Ergonomic Rail (Left in right-handed, Right in left-handed) containing Brush Library, Size, Opacity, Color/Material, active-tool sub-option trigger (e.g. `Lasso | Box` badge right on the rail when `Select` is active!), `3D Plane & Guides` trigger (displaying `3D`/`XY`/`YZ`/`XZ` + opening anchored `Plane & Guides` popover with `3D|XY|YZ|XZ`, `Draw 3D Guide`, `Primitives`, `Loft`, `Revolve`, `Saved Guides`, `Lock`, `Isolate`, live `Loft Tension`/`Bend`), and `Canvases` trigger (eliminating the floating top-left Canvases box!).
   - `BottomContextDock.tsx`: **Zero permanent bottom bar** in idle draw mode! Renders ONLY when an object is selected (Transform / Liquify / Flip / Gizmo), when `Liquify` is active, or a compact exit chip when `Draw 3D Guide` is active (plus a compact touch-only `Orbit` pill on coarse pointers).
   - `CanvasesRail.tsx`, `StageDrawer.tsx`, `CameraCubeWidget.tsx`, `BookmarksBar.tsx`, `BrushLibraryPopover.tsx`, `ColorMaterialPopover.tsx`: Mirror horizontal anchor side cleanly according to `handedness`!
   - `SettingsModal.tsx`: Centralized 4-tab settings modal (`Workspace`, `Drawing`, `Canvas & Templates`, `Shortcuts`) with real controls wired directly to `GuratEngine` & `useGuratStore`, zero placebo controls, zero em dashes, WCAG AA contrast in Light & Dark Studio, and Escape dismissal.

## 5. Quality & Craft Gates (`antislop` + `impeccable`)
- Zero em dashes (`—`) anywhere in `src/ui/` and `src/App.tsx`.
- WCAG AA contrast (`>= 4.5:1` text, `>= 3:1` controls) in Light & Dark Studio.
- `>= 40px` (`min-h-10 min-w-10`) touch targets, `cursor: pointer`/`not-allowed`, `:focus-visible`, `@media (prefers-reduced-motion: reduce)`.
- Full unit/UI tests + `tsc --noEmit` + `npm run build` + live `agent-browser` QA across Desktop Right-Handed Light, Desktop Dark (with synced backdrop + surface texture), Desktop Left-Handed (Kidal), Settings Modal, Starter Templates, and Mobile `390×844` with 0 errors and 0 overlaps.
