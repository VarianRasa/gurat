# Gurat Pro Studio Trilogy (Paket 1 + Paket 2 + Paket 3) — Implementation Plan

- **Branch / Worktree:** `feat/pro-studio-trilogy` (`E:\BIGprojek\gurat\.worktrees\pro-studio-trilogy`)
- **Mode:** `/goal` + `/antislop` (`during`) — autonomous end-to-end execution, TDD per task, independent whole-branch review, live `agent-browser` QA across Desktop Light/Dark/Kidal & Mobile `390×844`, merge to `main`, push, and live Cloudflare Pages deploy.

## Task 1 (Paket 1A): 640+ Procedural 3D Brush Synthesis Engine
- 8 true 3D builders (`ribbon`, `textured-ribbon`, `tube`, `scatter`, `multi-bristle`, `chain-stamp`, `bevel-ribbon`, `volumetric-cluster`) & 6 tube profiles (`round`, `oval`, `square-bevel`, `triangle`, `star`, `flat-extrude`).
- 40 deterministic offline seeded procedural `DataTexture` grains (lazy-generated, cached, disposed cleanly).
- Per-vertex `aColor` dynamics (`hueJitter`, `saturationJitter`, `lightnessJitter`, `gradientEndColor`) in `StrokeGeometryBuilder` + `StrokeMaterialFactory`.
- `BrushPackCatalog.ts`: 20 Studio Packs, **640+ distinct built-in 3D brushes** preserving all 48 legacy brush IDs 100% intact.
- `BrushRegistry.ts`: O(1) lookup, pack/tag/search indexing, `localStorage` Favorites & Recent history.
- `BrushSerializer.ts` v1 extended backward-compatibly for all new brush dynamics.

## Task 2 (Paket 1B): 640+ Brush Library UI & Custom Brush Studio v2
- `BrushLibraryPopover.tsx`: `All | Favorites | Recent | Custom`, 20 Studio Pack pills, Builder Tag filters, instant search, star favorite toggles, progressive slicing (smooth DOM performance for 640+ brushes).
- `CustomBrushModal.tsx` v2: all 8 builders, 6 tube profiles, 40 grains, bristle/chain params, color dynamics + live scratch pad preview.

## Task 3 (Paket 2A): Radial Symmetry, Eyedropper, Curve Edit, Orthographic, Snap-to-Endpoint, OBJ & Timelapse
- `RadialSymmetryConfig` (`3x..16x` around X/Y/Z) with live preview & atomic undo.
- 3D Eyedropper (`pickColorAt`, shortcut `I`).
- `CurveEditMath.ts`: `smoothSelectedStrokes`, `simplifySelectedStrokes`, `adjustSelectedStrokeThickness`, interactive 3D control-point editing (`beginCurveEdit`, drag handle, commit atomic undo).
- Orthographic vs Perspective camera toggle (`O`) in `CameraRig` + `GuratEngine`.
- Magnetic `snapToEndpoint` with 3D snap indicator ring.
- `ObjExporter.ts` (Wavefront `.obj` export) & `recordTimelapse` progressive stroke build WebM recording.

## Task 4 (Paket 2B): Interactive 3D Community Viewer, Color Harmony & Palettes, Precision/Curve UI
- `Community3DPreviewModal.tsx`: live interactive Three.js 3D preview inside Community Hub with full WebGL cleanup on close.
- `ColorMaterialPopover.tsx`: Color Harmony generator (Complementary, Analogous, Triadic, Split-Comp), Gradient Stroke end color, 3D Eyedropper button, saved custom palettes (`localStorage`).
- `BottomContextDock.tsx`: `Smooth`, `Simplify`, `Thickness -/+`, `Edit Curve` controls on stroke selection.
- `TopBar.tsx` / `SettingsModal.tsx` / `ExportModal.tsx`: Radial Symmetry, Ortho (`O`), Snap-to-Endpoint, `Export OBJ`, and `Timelapse Build (WebM)`.

## Task 5 (Paket 3A): Frame-by-Frame 3D Animation Timeline, Onion Skinning & Non-Destructive Group Modifiers
- `TimelineManager.ts`: frame count (`1..240`), FPS (`6 | 12 | 24`), play/pause/loop, frame operations (`add`, `duplicate`, `clear`, `delete`), per-stroke/fill `frameIndex?: number` (`undefined` = static prop across all frames).
- 3D Onion Skinning (`before` green / `after` blue non-editable ghost passes, automatically hidden on export).
- Animation WebM export (`mode: 'animation'`).
- `ModifierMath.ts` + `GroupModifiers`: `Line Boil / Wiggle`, `Build-On Reveal` (`setDrawRange`), and `Ink Outline / Rim`.
- Backward-compatible `.gurat` v3 persistence for `animation` config, `frameIndex`, and `group.modifiers`.

## Task 6 (Paket 3B): Animation Timeline Bar & Group Modifiers UI
- `TimelineBar.tsx`: collapsible bottom animation frame strip (mutually coordinated with `BookmarksBar` & `BottomContextDock`), Play/Pause, Prev/Next, frame cells with content dots, `+ Frame`, `Duplicate`, `Clear`, `FPS`, `Onion Skin` controls, and `Static / Frame` toggle.
- `StageDrawer.tsx`: per-group `Modifiers` panel (`Line Boil`, `Build-On`, `Ink Outline`).
- `ExportModal.tsx`: `Animation Sequence (WebM)` export button.

## Task 7: Whole-Branch Review, Fix Wave, Live Browser QA, Merge & Live Deploy
- Independent code & security review over `feat/pro-studio-trilogy`.
- Fix any Critical/Important findings, run `npx vitest run`, `npx tsc --noEmit`, `npm run build`, em-dash scan (`0`).
- Live `agent-browser` QA across Desktop Light/Dark/Kidal & Mobile `390×844` (0 console/WebGL errors, 0 overlaps).
- Merge to `main`, prune worktree, push `origin/main`, deploy live to `https://gurat.pages.dev/`, verify production bundle & APIs, emit `<!-- GOAL_COMPLETE -->`.
