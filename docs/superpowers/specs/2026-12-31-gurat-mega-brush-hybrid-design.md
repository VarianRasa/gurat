# Gurat Mega Brush Hybrid (1,280+ Built-in 3D Engine + Universal External Importer)

- **Date:** 2026-12-31
- **Selected Approach:** Opsi 3 (Hybrid) — Gelombang 1 (Next-Gen 3D Brush Engine with 1,280+ Built-in Brushes) + Gelombang 2 (Client-Side Universal External Brush Importer for `.brush`, `.brushset`, `.abr`, `.gbr`, `.myb`).
- **Status:** Draft for user approval (before implementation planning).

---

## 1. Intent & Goals
- **Why:** Users want thousands of genuinely expressive brush styles in Gurat 3D without hitting a ceiling of 640 presets, while keeping Gurat fast, local-first, zero-login-required, and true 3D.
- **Goals:**
  1. Expand built-in 3D brushes from `640` to **`1,280` distinct presets across `32` Studio Packs** by introducing **4 new true 3D geometry builders**, **8 live animated WebGL shader effects (`uTime`)**, and **20 new procedural grain textures** (`40 -> 60`).
  2. Unlock **unlimited external brushes** via a 100% client-side, zero-upload **Universal Brush Importer** supporting **Procreate (`.brush`, `.brushset`)**, **Photoshop (`.abr`)**, **GIMP (`.gbr`)**, and **MyPaint (`.myb`)**, automatically converting 2D brush tips/dynamics into usable 3D brushes stored locally in IndexedDB (`ProjectStore`).
  3. Preserve 100% backward compatibility with all 640 existing brush IDs, `.gurat` v1/v2/v3 projects, and `.guratbrush` v1 files.
- **Non-Goals & Anti-Goals:**
  - No fake clone padding (every new pack uses real geometric/shader/grain differentiation).
  - No audio-reactive microphone permissions in v1 (keep animated shaders smooth, deterministic, and privacy-first).
  - No server-side file parsing or heavy external zip/binary npm bloat.

---

## 2. Approaches Considered
1. **Opsi 1 (Next-Gen 3D Mega Engine Only):** Adds new 3D builders, animated shaders, and 1,280–1,500+ built-in presets, but blocks users from importing existing Procreate/Photoshop/GIMP/MyPaint brushes.
2. **Opsi 2 (Universal Importer Only):** Unlocks unlimited 2D brush tips from external formats, but misses native 3D innovations like animated Fire/Electricity/Comet shaders, 3D Hull sculpts, and Twisted 3D Braids.
3. **Opsi 3 (Hybrid — Selected):** Ships both in two disciplined waves so Gurat leads in native 3D brush expression AND opens its doors to the entire Procreate/Photoshop/GIMP/MyPaint ecosystem.

---

## 3. Architecture — Gelombang 1: Next-Gen 3D Brush Engine (1,280+ Built-in)

### 3.1 Four New 3D Geometry Builders (`BrushGeometryKind`: 8 -> 12)
In `src/engine/core/types.ts` and `src/engine/brushes/StrokeGeometryBuilder.ts`:
1. **`'hull-sculpt'`**: Sweeps a closed sculpted 3D hull volume along the stroke with optional `hullStyle?: 'faceted' | 'diamond' | 'smooth' | 'ribbon-hull'`. Faceted/diamond modes emit flat-shaded per-face normals for crisp low-poly sculptural strokes (inspired by Open Brush Hulls).
2. **`'twisted-braid'`**: Helically intertwines `braidStrands` (`2..4`) sub-tubes around the stroke spine at `braidTwistRate` (`0.5..6.0` turns/unit) for ropes, cables, braids, yarn, and jewelry.
3. **`'harmony-web'`**: Builds the primary ribbon/tube core PLUS thin organic chordal filaments connecting nearby non-adjacent samples along the curve (`webDensity: 0.1..1.0`, `webReach: 0.1..1.2`), inspired by Krita's Sketch/Harmony engine.
4. **`'architectural-extrude'`**: Sweeps crisp cross-sectional molding profiles (`moldingProfile?: 'cornice' | 'i-beam' | 'arch' | 'pipe-flange' | 'stair-step' | 'chevron'`) along 3D curves with consistent frame orientation for buildings, furniture, and industrial/sci-fi sketching.

### 3.2 Live Animated 3D Shaders (`uTime` Pipeline)
In `src/engine/core/types.ts`, `src/engine/brushes/StrokeMaterialFactory.ts`, and `src/engine/core/GuratEngine.ts`:
- Add `shaderFx?: BrushShaderFx` (`'none' | 'fire' | 'electricity' | 'plasma' | 'comet' | 'rainbow-wave' | 'shimmer' | 'pulse-glow' | 'water-flow'`) and `shaderSpeed?: number` (`0.2..4.0`, default `1.0`) to `BrushPreset` and `CustomBrushDefinition` (backward-compatible default `'none'`).
- Inject a shared `uTime` uniform (`{ value: 0 }`) plus per-material `uShaderFx` (`0..8`) and `uShaderSpeed` uniforms into `StrokeMaterialFactory.ts` across all stroke materials so Three.js `customProgramCacheKey` stays shared with zero shader recompilation spikes when switching brush FX! Track `guratShaderFx`/`guratShaderSpeed` in `GuratEngine.syncMaterialInstance` for both committed strokes and live preview meshes (`primaryPreviewMat`, `mirrorPreviewMat`, `radialPreviewMat`).
  - `fire`: animated flame flicker + warm heat gradient
  - `electricity`: high-frequency electric bolt flicker along UV `u`
  - `plasma`: dual-frequency iridescent energy waves
  - `comet`: travelling luminous comet tail pulse along UV `u`
  - `rainbow-wave`: continuous spectral hue shift travelling along the stroke
  - `shimmer`: animated sparkling metallic/disco glints
  - `pulse-glow`: smooth rhythmic luminous breathing
  - `water-flow`: scrolling liquid caustic shimmer along UV `u`
- `GuratEngine` maintains a dedicated `shaderClockSec` incremented by `dtSec` in `startLoop` ONLY when at least one animated-shader stroke or active preview brush has `shaderFx !== 'none'` (zero idle overhead on static scenes), and `exportVideo`'s `stepFrame` explicitly advances `materialFactory.updateTime(...)` across `'animation'`, `'turntable'`, `'timelapse'`, and `'sequence'` (restoring in `runRestore`).

### 3.3 Geometry Caps & Custom Tip Tiling Invariants
- In `StrokeGeometryBuilder.ts`, cap segment density and chord count in `'twisted-braid'` and `'harmony-web'` so `DynamicStrokeBuffer` stays silky smooth at 60fps during live drawing; include `'twisted-braid'`, `'architectural-extrude'`, and `'hull-sculpt'` in appropriate spline subdivision settings.
- In `BrushTextureFactory.ts`, allow optional `repeatWrap: boolean` on `getCustomTipTexture` (`RepeatWrapping` for continuous ribbon/tube modes vs `ClampToEdgeWrapping` for scatter stamps), and ensure `ExternalBrushImporter` always encodes tip PNGs as pure-white RGB `(255, 255, 255)` with luminance/alpha in the alpha channel so stroke color tinting never darkens.

### 3.4 Twenty New Procedural Grain Textures (`GRAIN_TEXTURE_IDS`: 40 -> 60)
In `src/engine/brushes/BrushTextureFactory.ts` (lazy-generated, deterministic seeded offline `DataTexture`, clean disposal):
- Continuous `RepeatWrapping` grains (non-zero alpha floor across `u = 0..1`):
  `fire-wisps`, `lightning-arc`, `plasma-veil`, `caustics`, `terrazzo`, `herringbone`, `woodgrain`, `marble-vein`, `concrete`, `metal-brush`, `knitted-wool`, `denim-weave`, `carbon-fiber`, `mosaic-tile`, `circuit-trace`, `feather-barb`, `sumi-dry`, `mypaint-charcoal`
- Discrete `ClampToEdgeWrapping` scatter stamps:
  `constellation`, `snowflake`

### 3.4 Twelve New Studio Packs (`BRUSH_PACKS`: 20 -> 32, Total = `1,280` Built-in Brushes)
In `src/engine/brushes/BrushPackCatalog.ts`:
- `animated-fire-plasma` (`pattern`, 52) — Animated Fire & Plasma
- `animated-electric-comet` (`pattern`, 52) — Lightning, Comet & Magic
- `animated-water-shimmer` (`nature`, 52) — Flowing Water & Shimmer
- `hull-lowpoly-sculpt` (`sculpt`, 54) — Low-Poly & Diamond Hull
- `braids-ropes-cables` (`sculpt`, 54) — Braids, Ropes & Cables
- `architecture-molding` (`sculpt`, 54) — Architecture & Moldings
- `harmony-web-sketch` (`sketch`, 52) — Harmony & Web Sketch
- `mypaint-natural-media` (`paint`, 56) — MyPaint Classic Media (CC0-inspired natural media recipes)
- `textiles-knits-weaves` (`sculpt`, 52) — Textiles, Knits & Weaves
- `stone-wood-materials` (`paint`, 54) — Wood, Stone & Metal
- `scifi-circuit-tech` (`pattern`, 52) — Sci-Fi Panels & Circuits
- `cosmic-weather-particles` (`nature`, 56) — Cosmic, Snow & Embers
- Total: `640` existing + `640` new = **`1,280` unique built-in 3D brushes** across **32 Studio Packs**.

### 3.5 Monochrome Icons, Live Cursor & Custom Brush Studio v3
- `BrushPackIcons.tsx`: add 12 new bespoke black-and-white monochrome SVG tool icons (`21 -> 33` unique icons).
- `BrushCursorOverlay.tsx`: add 4 new live cursor silhouettes (`hull-diamond`, `braid-helix`, `harmony-web`, `molding-profile`) + animated pulse hint when an animated shader brush is active.
- `BrushLibraryPopover.tsx`: update badge (`1,280+`), add Builder Filter chips (`Hull`, `Braid`, `Web`, `Molding`, `Animated`).
- `CustomBrushModal.tsx` v3: add all 4 new geometry profiles, contextual sliders (`Hull Style`, `Braid Strands/Twist`, `Web Density/Reach`, `Molding Profile`), `Animated Shader FX` selector + `FX Speed` slider, and all 60 filterable grains.
- `BrushSerializer.ts`: extend `.guratbrush` v1 backward-compatibly with optional `hullStyle`, `braidStrands`, `braidTwistRate`, `webDensity`, `webReach`, `moldingProfile`, `shaderFx`, `shaderSpeed`.

---

## 4. Architecture — Gelombang 2: Universal External Brush Importer

### 4.1 Zero-Dependency Client-Side Importer (`src/storage/ExternalBrushImporter.ts`)
- **Supported Formats:**
  1. **Gurat Native:** `.guratbrush`, `.json` (existing parser).
  2. **MyPaint (`.myb`):** Parses v2/v3 JSON brush definitions (`radius_logarithmic`, `opaque`, `hardness`, `dabs_per_basic_radius`, `offset_by_random`, `change_color_h/l/s`, `elliptical_dab_ratio/angle`, `slow_tracking`) into `CustomBrushDefinition` with matched builder/grain/color dynamics.
  3. **GIMP (`.gbr` v1 & v2):** Pure `DataView` big-endian header parser (`headerSize`, `version`, `width`, `height`, `bpp` 1 or 4, `GIMP` magic, `spacing`, null-terminated UTF-8 name, raw grayscale/RGBA pixels) -> normalized `256x256` alpha PNG `customTipDataUrl`.
  4. **Photoshop (`.abr` v1, v2, v6–v10):** Pure `DataView` binary parser handling legacy sampled brushes (v1/v2) and modern `8BIM` `samp` chunks (including PackBits RLE decompression for 8-bit/16-bit brush tip masks) -> normalized `256x256` alpha PNG `customTipDataUrl`.
  5. **Procreate (`.brush` & `.brushset`):** Pure browser ZIP reader supporting method `0` (Stored) and method `8` (Deflate via native `DecompressionStream('deflate-raw')`), scanning entries for `Shape.png` / `Grain.png` and extracting brush names from archive paths/`Brush.archive` -> converts grayscale tip bitmaps to clean alpha PNG `customTipDataUrl`.
- **Hard Security & Stability Guardrails:**
  - Max input file size: `25 MB` (`26,214,400` bytes).
  - Max single decompressed ZIP entry: `8 MB`; max total decompressed bytes: `48 MB` (anti zip-bomb protection).
  - Max raster dimension accepted before downsampling: `4096x4096`; all extracted brush tips are normalized and downsampled via `<canvas>` to `<= 256x256` PNG/WebP data URL strictly validated against `SAFE_CUSTOM_TIP_DATA_URL` and `MAX_CUSTOM_TIP_DATA_URL_LENGTH` (`360_000`).
  - Max brushes imported per batch: `60` (with clear UI notice if a pack contains more).
  - Every `DataView` read uses strict bounds helpers returning structured `{ ok: false, error }` instead of throwing uncaught exceptions.
  - Pure raster helper (`rasterizeMaskToPngDataUrl`) gracefully degrades in headless/jsdom tests via injectable encoder or clean fallback.

### 4.2 Batch Import Preview Modal (`src/ui/components/ExternalBrushImportModal.tsx`)
- Update `BrushLibraryPopover.tsx` (`accept=".guratbrush,.json,.myb,.gbr,.abr,.brush,.brushset"`) and `App.tsx` (`handleImportCustomBrushFile`) to inspect the raw `File` / `ArrayBuffer` (never calling `file.text()` on binary `.abr`/`.gbr`/`.brush`/`.brushset` formats!).
- Triggered automatically when clicking **Import** in `BrushLibraryPopover.tsx` with a multi-brush pack (`.brushset`, multi-tip `.abr`) or optionally any external brush file.
- Displays:
  - Detected format badge (`Procreate`, `Photoshop ABR`, `GIMP GBR`, `MyPaint MYB`) & brush count.
  - Selectable brush grid with rendered tip thumbnails, editable name, Select All / Clear toggles.
  - **3D Conversion Mode** selector (`Textured Ribbon`, `3D Tube`, `Scatter Stamp`, `Multi-Bristle`) so the user chooses how imported 2D brush tips behave in 3D space.
  - Clear partial-error / unsupported-entry reporting and one-click `Import Selected (N)` persisting into IndexedDB `ProjectStore` (via batch `saveCustomBrushes`) + `brushRegistry`.

---

## 5. Verification Plan
- **Unit Tests:**
  - Gelombang 1: 1,280+ catalog uniqueness & legacy 640 preservation, all 4 new geometry builders (winding, finite bounds, `aColor`/`aOpacity`), all 20 new grains (repeat vs stamp alpha invariants), `uTime` shader compilation & uniform updates, `.guratbrush` serializer round-trip, 33 unique monochrome icons, cursor shapes.
  - Gelombang 2: Binary fixture unit tests for `.myb` JSON, `.gbr` v2 (1-byte grayscale & 4-byte RGBA), `.abr` v1/v2 & v6+ `8BIM samp` (raw + PackBits RLE), `.brush`/`.brushset` ZIP archives (Stored & Deflate), plus malformed/oversized/zip-bomb security rejection tests and `ExternalBrushImportModal` UI tests.
- **Live Browser QA (`agent-browser`):** Desktop Light/Dark/Kidal + Mobile `390x844` verifying 1,280+ catalog, live animated shaders (`Fire`, `Electricity`, `Comet`), 3D Hull/Braid/Harmony/Molding strokes with 0 WebGL shader errors, monochrome icons, dynamic cursors, and external brush import flow.
- **Final Release:** Merge cleanly into `main`, verify full test suite + `tsc --noEmit` + `npm run build`, push `origin/main`, and deploy live to `https://gurat.pages.dev/`.
