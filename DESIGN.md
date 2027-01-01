# Gurat Studio Design System

Gurat uses an authored, minimalist **Operate-mode creative studio** design system built on Tailwind CSS v4 and semantic CSS custom properties (`--studio-*`) defined in `src/index.css`.

## Core Principles

- **Canvas first:** The infinite 3D viewport is the hero; chrome floats lightly on translucent surfaces and recedes while drawing.
- **Token-driven light & dark themes:** Every color, border, surface, shadow, and state derives from `[data-theme="light"]` and `[data-theme="dark"]` variables — never hardcode Tailwind palette colors (`emerald-*`, `amber-*`, `slate-*`, `dark:*`) in UI components.
- **Stylus & tablet ergonomics:** Primary interactive controls meet a `40px` (`2.5rem`) minimum touch target (`min-h-10` / `min-w-10`) and support Left-Handed Mode.
- **Consistent elevation & radii:** Floating pills use `rounded-full` (`.studio-pill`), popovers/drawers use `rounded-2xl` (`.studio-popover`), modals use `.studio-backdrop` + `.studio-popover rounded-[26px]`, and buttons/inputs use `rounded-xl` (`12px`) or `rounded-full`.

## Semantic Tokens (`src/index.css`)

| Role | Token(s) | Light | Dark |
|---|---|---|---|
| Canvas | `--studio-canvas` | `#f5f5f7` | `#111318` |
| Floating surface | `--studio-surface` | `rgba(255,255,255,0.78)` | `rgba(24,27,34,0.82)` |
| Elevated modal/popover | `--studio-surface-elevated` | `rgba(255,255,255,0.92)` | `rgba(26,29,37,0.94)` |
| Subtle fill / hover | `--studio-surface-subtle`, `--studio-hover` | Slate 4.5% / 7% | White 6% / 12% |
| Borders & dividers | `--studio-border`, `--studio-divider` | Slate 10% / 8% | White 13% / 10% |
| Text | `--studio-fg`, `--studio-fg-muted` | `#14161a` / `#525864` | `#f4f5f7` / `#9ca4b2` |
| Active selection | `--studio-active-bg`, `--studio-active-fg` | `#14161a` / `#ffffff` | `#f4f5f7` / `#14161a` |
| Accent & focus ring | `--studio-accent`, `--studio-ring` | `#1d4ed8` | `#60a5fa` |
| Success | `--studio-success`, `--studio-success-bg`, `--studio-success-border` | `#15803d` | `#4ade80` |
| Warning | `--studio-warning`, `--studio-warning-bg`, `--studio-warning-border` | `#9a3412` | `#fbbf24` |
| Danger | `--studio-danger`, `--studio-danger-bg` | `#b91c1c` | `#f87171` |
| 3D Axes | `--studio-axis-x/y/z` & `-bg` | Red / Green / Blue | Soft Red / Green / Blue |
| Modal backdrop | `--studio-backdrop` (`.studio-backdrop`) | `rgba(15,23,42,0.36)` + `6px` blur | `rgba(0,0,0,0.54)` + `6px` blur |

## Shared Component Primitives

- `.studio-pill` — Translucent floating bars (TopBar, BrushSidebar, BookmarksBar, TimelineBar).
- `.studio-popover` — Elevated glass panels and modal cards (`rounded-[26px]` for modals, `rounded-2xl` for popovers/drawers).
- `.studio-backdrop` — Standard modal overlay scrim (`bg: var(--studio-backdrop)` + `6px` backdrop blur).
- `.studio-btn` / `.studio-btn-active` / `.studio-btn-danger` — `40px` circular icon actions.
- `.studio-chip` / `.studio-chip-active` — `40px` rounded-xl (`12px`) pill-chips and primary actions.
- `.studio-slider` / `.studio-hue-slider` — Accessible range sliders with `40px` hit target.
- `.studio-scrollbar` — Thin custom scrollbar themed via `--studio-track`.
- `.comic-studio` (`src/ui/components/ComicStudio.css`) — Full-screen Comic Studio dialog styled with identical `--studio-*` glass headers, `40px` / `12px` controls, and elevated paper frame.

## Accessibility & Motion

- All focusable controls render a `2px` `--studio-accent` focus ring via `:focus-visible`.
- Disabled controls share `opacity: 0.38` and `cursor: not-allowed`.
- `@media (prefers-reduced-motion: reduce)` eliminates kinetic animations (`animate-ping`, scale/translate transforms, smooth scroll) while keeping subtle `80ms` color/opacity feedback transitions intact.

## User Appearance Customization (`src/ui/appearance/AppearanceSettings.ts`)

Users can personalize the studio UI live from **Settings > Workspace > Appearance & Interface Style** (persisted locally via `gurat-ui-prefs-v1`, without affecting 3D WebGL canvas DPR or pointer math):

- **Presets:** `Gurat Studio`, `Drafting CAD`, `Editorial Ink`, `Tablet Touch`, plus one-click `Reset Style`.
- **Color & Accent:** Light/Dark Studio + 6 WCAG AA accent palettes (`Cobalt`, `Graphite`, `Forest`, `Terracotta`, `Plum`, `Teal`).
- **Corner Geometry (`data-corners`):** `sharp` (`2–6px`), `crisp` (`6–14px`), `rounded` (`8–26px` default), `pill` (`12–32px` / capsule).
- **Surface & Border (`data-surface`, `data-border`):** `frosted` (with 65–100% panel opacity), `solid` (matte, no blur), `minimal` (flat hairline); border weights `hairline`, `standard`, `bold`.
- **Typography & Sizing (`--studio-font-family`, `--studio-font-scale`, `--studio-design-scale`, `--studio-control-size`):** 4 font stacks (`System Sans`, `Geometric`, `Editorial`, `Mono`), font scale (`90–120%`), component density (`Compact 36px`, `Comfortable 40px`, `Spacious 46px`), and design scale (`90–115%`).

