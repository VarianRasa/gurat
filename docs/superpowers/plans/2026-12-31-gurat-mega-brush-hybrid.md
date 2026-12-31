# Gurat Mega Brush Hybrid — Implementation Plan

- **Spec:** `docs/superpowers/specs/2026-12-31-gurat-mega-brush-hybrid-design.md`
- **Branch / Worktree:** `feat/mega-brush-hybrid` (`E:\BIGprojek\gurat\.worktrees\mega-brush-hybrid`)

## Task 1 (Gelombang 1A): Next-Gen 3D Engine (4 Builders, 8 Animated Shaders, 60 Grains, 1,280 Brushes)
- Extend `types.ts` with 4 new `BrushGeometryKind`s (`hull-sculpt`, `twisted-braid`, `harmony-web`, `architectural-extrude`), `BrushShaderFx` (`8` animated FX), `20` new `GrainTextureId`s (`40 -> 60`), and `12` new `BrushPackId`s (`20 -> 32`).
- Expand `BrushTextureFactory.ts` to 60 procedural grains + `repeatWrap` option on `getCustomTipTexture`.
- Implement the 4 new builders in `StrokeGeometryBuilder.ts` with finite bounds, outward winding, `aOpacity`/`aColor`, and segment caps.
- Wire shared `uTime` + `uShaderFx`/`uShaderSpeed` uniforms in `StrokeMaterialFactory.ts` and `shaderClockSec` + deterministic video export time progression in `GuratEngine.ts`.
- Expand `BrushPackCatalog.ts` to 32 Studio Packs / 1,280 unique built-in 3D brushes preserving all 640 existing IDs.
- Extend `BrushSerializer.ts` backward-compatibly and add `tests/engine/brushes/mega-hybrid-engine.test.ts`.

## Task 2 (Gelombang 1B): 33 Monochrome Icons, Live Cursors & Custom Brush Studio v3 UI
- Add 12 bespoke black-and-white monochrome SVG tool icons to `BrushPackIcons.tsx` (`21 -> 33`).
- Add 4 new live cursor silhouettes (`hull-diamond`, `braid-helix`, `harmony-web`, `molding-profile`) to `BrushCursorOverlay.tsx`.
- Update `BrushLibraryPopover.tsx` (`1,280+` badge, new Builder Filter chips `Hull`, `Braid`, `Web`, `Molding`, `Animated`) and `CustomBrushModal.tsx` v3 (new builders, sliders, animated FX selector, 60 grains).
- Add `tests/ui/mega-hybrid-ui.test.tsx`.

## Task 3 (Gelombang 2A): Zero-Dep Universal External Brush Importer Engine
- Build `src/storage/ExternalBrushImporter.ts` supporting `.myb` (v2/v3), `.gbr` (v1/v2), `.abr` (v1/v2 & v6+ `8BIM samp` + PackBits RLE), and `.brush`/`.brushset` (ZIP Stored & Deflate via `DecompressionStream('deflate-raw')`) with strict `25 MB` / zip-bomb / `<= 256x256` pure-white RGB+alpha PNG guardrails and max 60 brushes/batch.
- Add batch `saveCustomBrushes()` in `ProjectStore.ts`.
- Add `tests/storage/external-brush-importer.test.ts`.

## Task 4 (Gelombang 2B): Batch Import Preview Modal & App Wiring
- Build `src/ui/components/ExternalBrushImportModal.tsx` (format badge, thumbnail grid, Select All/Clear, editable names, 3D Conversion Mode selector, partial error banner, batch save).
- Update `BrushLibraryPopover.tsx` and `App.tsx` to pass raw `File` objects cleanly (never `file.text()` on binary formats).
- Add `tests/ui/external-brush-import-ui.test.tsx`.

## Task 5: Review, Live Browser QA, Merge & Deploy
- Whole-branch code & security review -> consolidated fix wave (if needed) -> live `agent-browser` QA across Desktop Light/Dark & Mobile `390x844` -> merge to `main`, unlink junction & prune worktree, verify tests/tsc/build, push `origin/main`, deploy live to `https://gurat.pages.dev/`.
