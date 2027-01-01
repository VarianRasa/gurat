# Gurat Hub

Persuade and Experience. ENERGY 3 / RHYTHM 3 / MOTION 3.

The reference is the supplied blue atelier with the artist between two painted walls. Keep each wall readable and leave the middle clear for the face, stylus and tablet. On narrow screens move the feature index below the illustration. Yellow paint identifies a route into the Studio. Barlow Condensed fits the angled signs. Full-width Barlow keeps the same letterforms legible in controls and instructions. The original layered portrait and live sketch recordings provide the visual evidence.

## Delivery Gate

### Hard Gate

- R-02 PASS. Zero em dashes across all routes (`/`, `/panduan`, `/harga`, `/komunitas`) verified in DOM text.
- R-03 PASS. Zero horizontal overflow at 320, 390, 768 and 1280 pixels across all four routes. Mobile atelier keeps the mascot clear and moves the feature index below the illustration; `.tour-nav` wraps 3+2 below 540px; tablet breakpoints hold 2-column gallery and clean stacked docs.
- R-17 PASS. Only real Studio facts appear (five strokes, three planes, 30-day Creator Pass, verified shortcuts/exports/releases from Studio source).
- R-18 PASS. No testimonial content.
- R-23 PASS. The owner supplied the reference and requested this mascot. Existing logo and Studio captures are reused with no unconfirmed assets created.
- R-24 PASS. Every header, sidebar (8 topics including `#sentuh` and `#rilis`), and tour link resolves to an existing section or route.
- R-25 PASS. All 16 verified text and non-text UI color pairings pass WCAG AA via `contrast-check.py` (minimum 5.10:1 on borders/controls, 8.86:1–14.47:1 on text).
- R-26 PASS. Portrait/ribbon switch, Orbit/Draw mode, color swatches, brush sizes, Undo button + `Ctrl+Z`, Reset, video clip switcher, tour nav, creator lookup validation/URL sync, and community filters/retry all execute real state changes.
- R-27 PASS. Canvas loading, static preview and ready states are separate. Community and creator lookup handle loading, empty, validation and non-JSON/network error states with retry.
- R-28 PASS. No FAQ.
- R-32 PASS. Keyboard skip link moves to `#konten`. Canvas supports arrow rotation, `Enter` drawing and `Ctrl+Z`/`Backspace` undo. High-contrast dual-ring `:focus-visible` covers all buttons, links, inputs, selects and canvas elements on both light and dark surfaces.
- R-33 PASS. React and CSS are authored directly; unused `@designcodeio/threeui` CSS dependency removed (CSS bundle cut from 96.8 kB to 24.8 kB).
- R-34 PASS. Single illustrated theme with consistent light/dark section surfaces.
- R-35 PASS. `tsc --noEmit` and `vite build` pass; headless Chrome click-through and responsive audit passed with zero console or page errors.
- R-36 PASS. No invented performance, security or business metrics; Web Vitals marked not measured.
- R-37 PASS. Supplied blue atelier image and `DESIGN.md` set the palette, perspective, typography and dials.
- R-38 PASS. Layered mascot geometry, Studio captures, export list, Touch/Stylus shortcuts and Studio release notes come directly from the Gurat repository.
- R-39 PASS. Native links, buttons (`type="button"`/`"submit"`), visible `<label for>` on all search/filter fields, `aria-hidden="true"` on decorative icons, `cursor: pointer`/`not-allowed`, and `prefers-reduced-motion` preserves static angled walls while disabling pointer parallax and transitions.
- R-40 PASS. Hero `<img>` has intrinsic dimensions and `fetchPriority="high"`; `<video>` and preview `<img>` elements include explicit width/height and aspect ratios. Web Vitals not measured.

### Purpose

- R-01 PASS. Cobalt and yellow follow the supplied studio palette.
- R-04 PASS. Brush, orbit and reset icons identify canvas tools.
- R-06 PASS. Condensed type fits the angled walls. Body type keeps longer instructions readable.
- R-07 PASS. The floor grid shows depth in the interactive canvas.
- R-08 PASS. The Studio arrow marks a destination outside Hub. The tour arrow points down the page.
- R-09 PASS. Wall text doubles as navigation without badges.
- R-10 PASS. Solid tool surfaces keep text readable.
- R-12 PASS. Offset lettering suggests painted dimensional signage.
- R-13 PASS. No glow treatment.
- R-14 PASS. Feature notes sit in open columns with a rule between them.
- R-19 PASS. Pointer perspective reveals wall angles. Scrolling changes the active demonstration.
- R-22 PASS. The central artist is the source of Gurat’s logo.

### Liveliness

- Dials PASS. The reference set the three high dials before implementation.
- Consistency PASS. Wall perspective leads into the working canvas and scroll tour.
- Focus PASS. The artist anchors the opening and the portrait anchors the demo.
- Space PASS. Clear central space protects the silhouette and separate film columns protect the player.
- Accent PASS. Yellow connects the painted path with Studio actions.
- Motif PASS. Condensed lettering repeats in the demo, film and final invitation.
- Direction PASS. The opening adapts the supplied room to product navigation.

### Craft and quality

- C-1 PASS. Each wall has a separate task, start drawing or inspect features.
- C-2 PASS. Links, controls and media were exercised.
- C-3 PASS. The demo explains the logo, the clips show drawing and the tour introduces tools.
- C-4 PASS. Desktop, mobile widths and keyboard tested.
- C-5 PASS. Product examples come from Studio.
- R-05 PASS. Room, interactive drawing area, film and pinned tour use distinct compositions.
- R-11 PASS. Compact corners distinguish controls from the angled canvas.
- R-15 PASS. Actions name their destinations or tools.
- R-16 PASS. Copy describes drawing, rotating and selecting planes.
- R-20 PASS. The mascot remains identifiable independently of the wordmark.
- R-21 PASS. Dark blue walls frame the light drawing area.
- R-29 PASS. Blue and paper white carry the layout with yellow as the accent.
- R-30 PASS. Original Gurat artwork establishes the visual identity.
- R-31 PASS. The opening notes record typography, space, palette and image decisions.

### Click-through

Skip link → `#konten`. Both brand links and Hub → `/`. Panduan → `/panduan` (8 sidebar topics including `#sentuh` shortcut table and `#rilis` v2.5.0–v2.3.0 notes, zero missing targets). Harga → `/harga` (empty submit validation, invalid username validation, `@username` normalization + `?kreator=` URL sync, clean non-JSON error state). Komunitas → `/komunitas` (Karya/Brush segment switch, visible search & access filter labels, error + retry state). Buka Studio, Mulai menggambar and Buka Gurat Studio → `gurat.pages.dev`. Privasi → `gurat.pages.dev/privacy.html`.

Putar maskot → `#maskot`. Tonton prosesnya → `#film`. Tur fitur 3D → `#tur`. Coba objek pita ↔ Lihat maskot toggle. Orbit ↔ Gambar mode, 4 color swatches, 3 brush sizes (Tipis/Sedang/Tebal), keyboard `Enter` stroke drawing, Undo button + `Ctrl+Z` undo, Reset demo. Menggambar ↔ Rotasi 3D video switcher. Five tour chapter links. Zero console or page errors across 1280, 768, 390 and 320 px viewports.
