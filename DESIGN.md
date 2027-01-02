# Gurat Studio Design System (shadcn/ui + Tailwind CSS v4)

Gurat uses an authored, minimalist **Operate-mode creative studio** design system built on **shadcn/ui** (`components.json`, Radix UI primitives, Tailwind CSS v4 `@theme inline`, OKLCH semantic tokens) bridged seamlessly with Gurat Studio's floating spatial chrome tokens (`--studio-*`) defined in `src/index.css`.

Dial: ENERGY 1 / RHYTHM 1 / MOTION 1

## Core Principles

- **Canvas first:** The infinite 3D viewport is the hero; chrome floats lightly on translucent surfaces and recedes while drawing.
- **Official shadcn/ui OKLCH semantic tokens:** Every surface, text, border, interactive state, chart color, and sidebar layer derives from `:root` / `.dark` (synced with `[data-theme="light"]` and `[data-theme="dark"]`). Never hardcode raw palette utilities (`emerald-*`, `amber-*`, `slate-*`) in UI components.
- **Stylus & tablet ergonomics:** Primary interactive controls meet a `40px` (`2.5rem`) minimum touch target (`min-h-10` / `min-w-10`) and support Left-Handed Mode.
- **Consistent elevation & radii:** shadcn/ui components read `--radius` (`--radius-sm`, `--radius-md`, `--radius-lg`, `--radius-xl`). Floating pills use `.studio-pill`, popovers/drawers use `.studio-popover`, and modals use `.studio-backdrop` + `.studio-popover`.

## shadcn/ui Architecture (`components.json` & `src/components/ui/`)

- **Configuration:** `components.json` (`style: "new-york"`, `rsc: false`, `tsx: true`, `cssVariables: true`, `tailwind.css: "src/index.css"`, aliases `@/components/ui`, `@/lib/utils`).
- **Utility helper:** `src/lib/utils.ts` (`cn` via `clsx` + `tailwind-merge`).
- **Installed shadcn/ui primitives (`src/components/ui/`):**
  `Accordion`, `Alert`, `Badge`, `Button`, `Card`, `Checkbox`, `Dialog`, `DropdownMenu`, `Input`, `Label`, `Popover`, `Progress`, `ScrollArea`, `Select`, `Separator`, `Skeleton`, `Slider`, `Switch`, `Tabs`, `Textarea`, `Toggle`, `ToggleGroup`, `Tooltip` (exported via `src/components/ui/index.ts`, with `<TooltipProvider>` mounted in `src/main.tsx`).

## Official shadcn/ui Theme System (`src/ui/appearance/ShadcnThemes.ts`)

Users can configure the complete shadcn/ui design system live from **Settings > Workspace > Appearance & Interface Style > shadcn/ui Design System** (persisted locally via `gurat-ui-prefs-v1`, with one-click **Copy CSS** and **Export `.css`**):

- **9 Base Colors (neutral scales):** `Neutral`, `Zinc`, `Stone`, `Slate`, `Gray`, `Mauve`, `Olive`, `Mist`, `Taupe`. Each updates `--background`, `--foreground`, `--card`, `--popover`, `--secondary`, `--muted`, `--accent`, `--border`, `--input`, `--ring`, `--sidebar-*`, and bridges into `--studio-canvas`, `--studio-surface`, `--studio-fg`, and `--studio-fg-muted`.
- **18 Color Themes (accents):** `Default` (monochrome base primary) plus `Blue`, `Red`, `Rose`, `Orange`, `Amber`, `Yellow`, `Lime`, `Green`, `Emerald`, `Teal`, `Cyan`, `Sky`, `Indigo`, `Violet`, `Purple`, `Fuchsia`, `Pink`. Each updates `--primary`, `--primary-foreground`, `--ring`, `--chart-1..5`, `--sidebar-primary`, and bridges into `--studio-active-bg`, `--studio-active-fg`, and `--studio-accent`.
- **8 shadcn/ui Design Styles:** `Vega` (classic New York), `Nova` (compact), `Maia` (soft rounded), `Lyra` (boxy sharp mono), `Mira` (dense inspector), `Luma` (spacious touch), `Sera` (editorial serif minimal), `Rhea` (restrained minimal).
- **6 Radius Tokens (`--radius`):** `0rem`, `0.3rem`, `0.5rem`, `0.625rem` (default), `0.75rem`, `1.0rem`.

## Semantic Tokens (`src/index.css`)

| Role | shadcn/ui Token(s) | Studio Bridge Token(s) |
|---|---|---|
| Base canvas & surface | `--background`, `--foreground` | `--studio-canvas`, `--studio-fg` |
| Floating & elevated cards | `--card`, `--popover` | `--studio-surface`, `--studio-surface-elevated` |
| Secondary & muted chrome | `--secondary`, `--muted`, `--muted-foreground` | `--studio-surface-subtle`, `--studio-fg-muted` |
| Borders & inputs | `--border`, `--input` | `--studio-border`, `--studio-divider` |
| Primary & active selection | `--primary`, `--primary-foreground` | `--studio-active-bg`, `--studio-active-fg` |
| Accent & focus ring | `--accent`, `--ring` | `--studio-accent`, `--studio-ring` |
| Semantic status | `--destructive`, `--destructive-foreground` | `--studio-success`, `--studio-warning`, `--studio-danger` |
| Data visualization | `--chart-1` .. `--chart-5` | Theme-synced chart swatches |
| Sidebar chrome | `--sidebar`, `--sidebar-primary`, `--sidebar-accent`, `--sidebar-border` | Harmonized with `minimal` surface mode |
| Radius | `--radius`, `--radius-sm/md/lg/xl` | `--studio-radius-sm/md/lg/modal/pill/btn` |

## Shared Component Primitives

- `src/components/ui/*` (`@/components/ui`): Official Radix-backed shadcn/ui components using `@theme inline` tokens.
- `src/ui/components/ShadcnThemeWorkbench.tsx`: Live theme customizer, interactive component kit preview (Components / UI States / CSS Variables), and CSS exporter inside Settings.
- `.studio-pill`: Translucent floating bars (TopBar, BrushSidebar, BookmarksBar, TimelineBar).
- `.studio-popover`: Elevated panels and modal cards.
- `.studio-backdrop`: Standard modal overlay scrim (`bg: var(--studio-backdrop)` + `6px` backdrop blur).
- `.studio-btn` / `.studio-btn-active` / `.studio-btn-danger`: `40px` circular icon actions.
- `.studio-chip` / `.studio-chip-active`: `40px` rounded-xl pill-chips and studio actions.
- `.studio-slider` / `.studio-hue-slider`: Accessible range sliders with `40px` hit target.
- `.studio-scrollbar`: Thin custom scrollbar themed via `--studio-track`.
- `.comic-studio` (`src/ui/components/ComicStudio.css`): Full-screen Comic Studio dialog styled with identical `--studio-*` tokens.

## Accessibility & Motion

- All focusable controls render a high-contrast focus ring via `:focus-visible` (never removed without a visible replacement).
- All interactive elements expose `cursor: pointer` in the base layer; disabled controls show `opacity: 0.38` and `cursor: not-allowed`.
- Every shadcn/ui base color and color theme pairing meets WCAG AA contrast (>= 4.5:1 for normal text, >= 3:1 for large text and UI boundaries) across both Light and Dark modes.
- `@media (prefers-reduced-motion: reduce)` eliminates kinetic animations while keeping crisp `80ms` color/opacity state feedback intact.

## User Appearance Customization (`src/ui/appearance/AppearanceSettings.ts`)

Users can personalize the studio UI live from **Settings > Workspace > Appearance & Interface Style** (persisted locally via `gurat-ui-prefs-v1`, without affecting 3D WebGL canvas DPR or pointer math):

- **Studio Presets:** `Gurat Studio`, `Drafting CAD`, `Editorial Ink`, `Tablet Touch`, plus one-click `Reset Style`.
- **shadcn/ui Presets & Tokens:** 8 styles (`Vega`..`Rhea`), 9 base colors (`Neutral`..`Taupe`), 18 color themes (`Default`..`Pink`), and 6 radius values (`0`..`1.0rem`).
- **Studio Fine-Tuning:** Light/Dark Studio, 6 monochrome focus accents (`Cobalt`, `Graphite`, `Forest`, `Terracotta`, `Plum`, `Teal`), corner geometry (`sharp`, `crisp`, `rounded`, `pill`), surface finish (`frosted` with 65–100% opacity, `solid`, `minimal`), border weights (`hairline`, `standard`, `bold`), 4 font stacks (`System Sans`, `Geometric`, `Editorial`, `Mono`), font scale (`90–120%`), component density (`Compact 36px`, `Comfortable 40px`, `Spacious 46px`), and design scale (`90–115%`).
