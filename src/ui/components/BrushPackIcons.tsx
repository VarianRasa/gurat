import type { BrushPackId } from '../../engine/core/types';

export type BrushPackIconId = BrushPackId | 'all';

export const BRUSH_PACK_ICON_IDS: readonly BrushPackIconId[] = Object.freeze([
  'all',
  'pencils-graphite',
  'charcoal-conte',
  'technical-pens',
  'pastels-chalk',
  'manga-comic',
  'calligraphy-sumi',
  'watercolor-wash',
  'gouache-tempera',
  'oil-impasto',
  'acrylic-knife',
  'markers-highlighters',
  'airbrush-mist',
  'clay-sculpt',
  'chains-fabrics',
  'botanical-foliage',
  'clouds-weather',
  'hair-fur-feathers',
  'hatching-etching',
  'neon-scifi-fx',
  'halftone-retro',
  'animated-fire-plasma',
  'animated-electric-comet',
  'animated-water-shimmer',
  'hull-lowpoly-sculpt',
  'braids-ropes-cables',
  'architecture-molding',
  'harmony-web-sketch',
  'mypaint-natural-media',
  'textiles-knits-weaves',
  'stone-wood-materials',
  'scifi-circuit-tech',
  'cosmic-weather-particles',
]);

export interface BrushPackIconProps {
  packId?: BrushPackIconId | null;
  className?: string;
}

/**
 * Bespoke monochrome black-and-white studio tool silhouettes aligned with
 * Gurat's minimalist design system. Adapts cleanly across Light Studio,
 * Dark Studio, and inverted active pill surfaces via `currentColor`.
 */
export function BrushPackIcon({
  packId = 'all',
  className = 'h-4 w-4 shrink-0',
}: BrushPackIconProps) {
  const id: BrushPackIconId = packId ?? 'all';

  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.55}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-pack-icon={id}
      className={className}
    >
      {renderPackGlyph(id)}
    </svg>
  );
}

function renderPackGlyph(id: BrushPackIconId) {
  switch (id) {
    case 'all':
      // 2x2 minimalist studio tool grid
      return (
        <>
          <rect x="3" y="3" width="5.5" height="5.5" rx="1.4" />
          <rect x="11.5" y="3" width="5.5" height="5.5" rx="1.4" />
          <rect x="3" y="11.5" width="5.5" height="5.5" rx="1.4" />
          <rect x="11.5" y="11.5" width="5.5" height="5.5" rx="1.4" fill="currentColor" />
        </>
      );

    case 'pencils-graphite':
      // Sharpened drafting graphite pencil with conical tip and solid lead point
      return (
        <>
          <path d="M13.6 3.2L16.8 6.4L7.4 15.8L3.4 16.6L4.2 12.6L13.6 3.2Z" />
          <path d="M11.7 5.1L14.9 8.3" />
          <path d="M4.2 12.6L7.4 15.8" />
          <path d="M3.4 16.6L5.1 14.9" strokeWidth={2.1} />
        </>
      );

    case 'charcoal-conte':
      // Chunky beveled vine charcoal stick with dry grain dust specks
      return (
        <>
          <path d="M13.2 3.2L16.8 6.8L8.4 15.2L4.8 11.6L13.2 3.2Z" fill="currentColor" fillOpacity={0.14} />
          <path d="M13.2 3.2L16.8 6.8L8.4 15.2L4.8 11.6L13.2 3.2Z" />
          <path d="M4.8 11.6L3.6 15.4L7.4 16.2L8.4 15.2" />
          <circle cx="13.5" cy="16" r="0.8" fill="currentColor" stroke="none" />
          <circle cx="16.2" cy="14.2" r="0.65" fill="currentColor" stroke="none" />
          <circle cx="10.8" cy="16.9" r="0.6" fill="currentColor" stroke="none" />
        </>
      );

    case 'technical-pens':
      // Rapidograph technical drafting pen with stepped collar and fine needle nib
      return (
        <>
          <path d="M13.8 2.8L17.2 6.2L10.8 12.6L7.4 9.2L13.8 2.8Z" />
          <path d="M7.4 9.2L5.5 12.5L7.5 14.5L10.8 12.6" />
          <path d="M5.5 12.5L3 17" strokeWidth={1.35} />
          <path d="M11.6 5L15 8.4" />
        </>
      );

    case 'pastels-chalk':
      // Squared chalk / pastel stick with angled face and paper wrapper line
      return (
        <>
          <path d="M4.2 12.4L12.4 4.2C13 3.6 14 3.6 14.6 4.2L16.2 5.8C16.8 6.4 16.8 7.4 16.2 8L8 16.2H4.2V12.4Z" />
          <path d="M9.6 7L13.4 10.8" />
          <path d="M4.2 16.2H15.8" strokeDasharray="1.8 2.2" />
        </>
      );

    case 'manga-comic':
      // Classic pointed G-pen comic ink nib with breather hole and center split
      return (
        <>
          <path d="M15.8 3.2L17 4.4L12.8 8.6L11.6 7.4L15.8 3.2Z" />
          <path d="M11.6 7.4L7.4 8.6L3.4 16.6L11.4 12.6L12.8 8.6" />
          <path d="M3.4 16.6L8.4 11.6" />
          <circle cx="9.2" cy="10.8" r="1.05" fill="currentColor" stroke="none" />
        </>
      );

    case 'calligraphy-sumi':
      // Tapered sumi-e ink brush head with bamboo handle and ink ferrule
      return (
        <>
          <path d="M14.5 2.8L17.2 5.5L11.6 11.1L8.9 8.4L14.5 2.8Z" />
          <path
            d="M8.9 8.4C6.6 9.2 5.5 11.6 4.8 13.7C4.4 14.9 3.8 16 3 16.8C4.8 16.7 7.1 16 8.8 14.5C10.2 13.3 11 12 11.6 11.1"
            fill="currentColor"
            fillOpacity={0.16}
          />
          <path d="M8.9 8.4C6.6 9.2 5.5 11.6 4.8 13.7C4.4 14.9 3.8 16 3 16.8C4.8 16.7 7.1 16 8.8 14.5C10.2 13.3 11 12 11.6 11.1" />
        </>
      );

    case 'watercolor-wash':
      // Soft round watercolor mop brush with subtle water droplet
      return (
        <>
          <path d="M12.8 3L15.4 5.6L10.6 10.4L8 7.8L12.8 3Z" />
          <path d="M8 7.8C5.8 8.6 4.8 11.2 4 14.6C7.4 13.8 10 12.8 10.6 10.4" />
          <path
            d="M15.4 11.6C15.4 11.6 17.5 14 17.5 15.4C17.5 16.6 16.55 17.5 15.4 17.5C14.25 17.5 13.3 16.6 13.3 15.4C13.3 14 15.4 11.6 15.4 11.6Z"
            fill="currentColor"
            fillOpacity={0.16}
          />
          <path d="M15.4 11.6C15.4 11.6 17.5 14 17.5 15.4C17.5 16.6 16.55 17.5 15.4 17.5C14.25 17.5 13.3 16.6 13.3 15.4C13.3 14 15.4 11.6 15.4 11.6Z" />
        </>
      );

    case 'gouache-tempera':
      // Wide square-flat poster / gouache brush with ferrule and crisp flat bristles
      return (
        <>
          <path d="M7.5 2.8H12.5V7.4H7.5V2.8Z" />
          <path d="M5.2 7.4H14.8V10.4H5.2V7.4Z" fill="currentColor" fillOpacity={0.14} />
          <path d="M5.2 7.4H14.8V10.4H5.2V7.4Z" />
          <path d="M5.2 10.4L4.4 16.8H15.6L14.8 10.4" />
          <path d="M8.2 13.2V16.8" />
          <path d="M11.8 13.2V16.8" />
        </>
      );

    case 'oil-impasto':
      // Hog-bristle filbert oil brush with layered bristle tines
      return (
        <>
          <path d="M13.6 2.8L17.2 6.4L12.6 11L9 7.4L13.6 2.8Z" />
          <path d="M9 7.4L4.5 11.9C3.4 13 3.4 14.8 4.5 15.8C5.6 16.9 7.4 16.9 8.5 15.8L12.6 11" />
          <path d="M6.3 10.1L9.9 13.7" />
          <path d="M5.4 14.6L7.6 12.4" />
        </>
      );

    case 'acrylic-knife':
      // Angled diamond palette knife blade with cranked neck and handle
      return (
        <>
          <path d="M14.4 3.2L16.8 5.6L13.4 9L11 6.6L14.4 3.2Z" />
          <path d="M12.2 7.8L10.4 9.6" />
          <path
            d="M10.4 9.6L6.4 10.6L3.2 16.8L9.4 13.6L10.4 9.6Z"
            fill="currentColor"
            fillOpacity={0.14}
          />
          <path d="M10.4 9.6L6.4 10.6L3.2 16.8L9.4 13.6L10.4 9.6Z" />
        </>
      );

    case 'markers-highlighters':
      // Broad chisel-tip alcohol marker with slanted felt nib
      return (
        <>
          <path d="M11.6 3.2L16.8 8.4L10.4 14.8L5.2 9.6L11.6 3.2Z" />
          <path d="M5.2 9.6L3.4 13.8L6.2 16.6L10.4 14.8" />
          <path d="M3.4 13.8L6.2 16.6L3.2 17L3.4 13.8Z" fill="currentColor" />
          <path d="M9.6 5.2L14.8 10.4" />
        </>
      );

    case 'airbrush-mist':
      // Gravity-feed airbrush nozzle + paint cup with soft spray mist dots
      return (
        <>
          <path d="M8.5 9.6H16.8V12.4H8.5L6.2 11L8.5 9.6Z" />
          <path d="M11.2 9.6V5.8H14.8V9.6" />
          <path d="M10.6 5.8H15.4" />
          <circle cx="3.8" cy="11" r="0.85" fill="currentColor" stroke="none" />
          <circle cx="4.6" cy="8.5" r="0.7" fill="currentColor" stroke="none" />
          <circle cx="4.6" cy="13.5" r="0.7" fill="currentColor" stroke="none" />
          <circle cx="2.7" cy="9.7" r="0.55" fill="currentColor" stroke="none" />
          <circle cx="2.7" cy="12.3" r="0.55" fill="currentColor" stroke="none" />
        </>
      );

    case 'clay-sculpt':
      // Double-ended clay modeling wire-loop sculpt tool
      return (
        <>
          <path d="M7.6 12.4L12.4 7.6" strokeWidth={2} />
          <path d="M12.4 7.6C13.6 6.4 14.6 3.6 16.2 4.2C17.8 4.8 16.8 7.8 15.2 9C14.1 9.8 13.1 8.4 12.4 7.6Z" />
          <path d="M7.6 12.4C6.4 13.6 5.4 16.4 3.8 15.8C2.2 15.2 3.2 12.2 4.8 11C5.9 10.2 6.9 11.6 7.6 12.4Z" />
        </>
      );

    case 'chains-fabrics':
      // Interlocking 2-link chain & stitch silhouette
      return (
        <>
          <rect x="3" y="6.8" width="8.2" height="4.8" rx="2.4" transform="rotate(-35 7.1 9.2)" />
          <rect x="8.8" y="8.4" width="8.2" height="4.8" rx="2.4" transform="rotate(-35 12.9 10.8)" />
        </>
      );

    case 'botanical-foliage':
      // Clean botanical leaf with curved midrib stem
      return (
        <>
          <path
            d="M16.2 3.8C11.2 4 6.6 6.6 4.8 11.6C4.4 12.8 4.2 14 4.2 15.4C5.6 15.4 6.8 15.2 8 14.8C13 13 15.6 8.4 16.2 3.8Z"
            fill="currentColor"
            fillOpacity={0.12}
          />
          <path d="M16.2 3.8C11.2 4 6.6 6.6 4.8 11.6C4.4 12.8 4.2 14 4.2 15.4C5.6 15.4 6.8 15.2 8 14.8C13 13 15.6 8.4 16.2 3.8Z" />
          <path d="M3.4 16.6L11.6 8.4" />
        </>
      );

    case 'clouds-weather':
      // Organic cumulus cloud silhouette
      return (
        <path
          d="M5.8 14.8H14.5C16.1 14.8 17.4 13.5 17.4 11.9C17.4 10.4 16.3 9.2 14.8 9C14.3 6.7 12.3 5 9.9 5C7.3 5 5.2 6.9 4.9 9.4C3.6 9.8 2.6 11 2.6 12.4C2.6 13.7 4 14.8 5.8 14.8Z"
          fill="currentColor"
          fillOpacity={0.1}
        />
      );

    case 'hair-fur-feathers':
      // Tapered feather quill / silky hair strands
      return (
        <>
          <path d="M16.4 3.6C12.2 3.8 8.4 6.2 6.2 10.2L5 12.6L7.4 11.4C11.4 9.2 14.8 7 16.4 3.6Z" />
          <path d="M3.4 16.6L12.2 7.8" />
          <path d="M9.4 10.6L12.4 11.4" />
          <path d="M11.6 8.4L14.2 8.8" />
        </>
      );

    case 'hatching-etching':
      // Crisp engraving crosshatch strokes
      return (
        <>
          <path d="M3.5 9.5L9.5 3.5" />
          <path d="M3.5 14.5L14.5 3.5" />
          <path d="M5.5 16.5L16.5 5.5" />
          <path d="M10.5 16.5L16.5 10.5" />
          <path d="M4.2 11.8L8.2 15.8" strokeOpacity={0.65} />
          <path d="M7.5 8.5L13.5 14.5" strokeOpacity={0.65} />
        </>
      );

    case 'neon-scifi-fx':
      // Luminous neon tube loop / electric plasma arc
      return (
        <>
          <path d="M3.5 13.5C5.5 6.5 14.5 6.5 16.5 13.5" />
          <path d="M6 15C7.6 10.2 12.4 10.2 14 15" strokeOpacity={0.55} />
          <circle cx="10" cy="5.2" r="1.2" fill="currentColor" stroke="none" />
          <path d="M10 2.5V3.4" />
          <path d="M14.2 3.8L13.4 4.6" />
          <path d="M5.8 3.8L6.6 4.6" />
        </>
      );

    case 'halftone-retro':
      // 3x3 graduated halftone dot matrix (large -> medium -> fine)
      return (
        <>
          <circle cx="4.8" cy="5" r="1.85" fill="currentColor" stroke="none" />
          <circle cx="10" cy="5" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="15.2" cy="5" r="0.95" fill="currentColor" stroke="none" />
          <circle cx="4.8" cy="10" r="1.5" fill="currentColor" stroke="none" />
          <circle cx="10" cy="10" r="1.15" fill="currentColor" stroke="none" />
          <circle cx="15.2" cy="10" r="0.8" fill="currentColor" stroke="none" />
          <circle cx="4.8" cy="15" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="10" cy="15" r="0.85" fill="currentColor" stroke="none" />
          <circle cx="15.2" cy="15" r="0.6" fill="currentColor" stroke="none" />
        </>
      );

    case 'animated-fire-plasma':
      // Layered rising flame silhouette with inner incandescent core
      return (
        <>
          <path d="M10.2 2.4C11.6 5.2 15.2 7.4 15.2 11.4C15.2 14.8 12.8 17.2 10 17.2C7.2 17.2 4.8 14.8 4.8 11.4C4.8 9.2 5.9 7.6 7.2 6.4C7.3 8.1 8.1 8.9 8.8 9C8.2 6.6 8.8 4.4 10.2 2.4Z" />
          <path d="M10 17.2C11.4 17.2 12.4 15.8 12.4 14.2C12.4 12.6 11.1 11.6 10.3 10.4C9.1 11.6 7.6 12.7 7.6 14.2C7.6 15.8 8.6 17.2 10 17.2Z" fill="currentColor" fillOpacity={0.28} />
        </>
      );

    case 'animated-electric-comet':
      // Crisp lightning bolt beside trailing spark dot
      return (
        <>
          <path d="M11.6 2.5L5.2 10.6H9.9L8.4 17.5L14.8 9.4H10.1L11.6 2.5Z" fill="currentColor" fillOpacity={0.18} />
          <circle cx="4.2" cy="4.8" r="1" fill="currentColor" stroke="none" />
          <circle cx="15.8" cy="15.2" r="0.9" fill="currentColor" stroke="none" />
        </>
      );

    case 'animated-water-shimmer':
      // Triple flowing caustic wave crest with shimmer star
      return (
        <>
          <path d="M2.6 9.2C4.6 7 6.8 7 8.8 9.2C10.8 11.4 13 11.4 15 9.2C16 8.1 16.8 7.8 17.4 8" />
          <path d="M2.6 13.8C4.6 11.6 6.8 11.6 8.8 13.8C10.8 16 13 16 15 13.8C16 12.7 16.8 12.4 17.4 12.6" />
          <path d="M10 3.2L10.7 4.9L12.4 5.6L10.7 6.3L10 8L9.3 6.3L7.6 5.6L9.3 4.9L10 3.2Z" fill="currentColor" stroke="none" />
        </>
      );

    case 'hull-lowpoly-sculpt':
      // Faceted hexagonal diamond hull wireframe
      return (
        <>
          <path d="M10 2.6L16.4 6.6L16.4 13.4L10 17.4L3.6 13.4L3.6 6.6L10 2.6Z" />
          <path d="M10 2.6L10 17.4" strokeOpacity={0.6} />
          <path d="M3.6 6.6L10 10.6L16.4 6.6" strokeOpacity={0.75} />
          <path d="M3.6 13.4L10 10.6L16.4 13.4" strokeOpacity={0.5} />
        </>
      );

    case 'braids-ropes-cables':
      // Helically intertwined S-curve braid strands
      return (
        <>
          <path d="M3.6 15.2C6.8 15.2 6.8 4.8 10 4.8C13.2 4.8 13.2 15.2 16.4 15.2" />
          <path d="M3.6 4.8C6.8 4.8 6.8 15.2 10 15.2C13.2 15.2 13.2 4.8 16.4 4.8" />
          <path d="M7.2 10H12.8" strokeOpacity={0.45} />
        </>
      );

    case 'architecture-molding':
      // Structural I-beam cross-section silhouette
      return (
        <>
          <path d="M4.2 3.4H15.8V6.2H12V13.8H15.8V16.6H4.2V13.8H8V6.2H4.2V3.4Z" fill="currentColor" fillOpacity={0.14} />
        </>
      );

    case 'harmony-web-sketch':
      // Organic sketch arc bridged with chordal web filaments
      return (
        <>
          <path d="M3.2 14.6C5.6 5.2 14.4 5.2 16.8 14.6" />
          <path d="M4.4 11.4L15.6 11.4" strokeOpacity={0.65} />
          <path d="M6.2 8.2L14.2 14.2" strokeOpacity={0.55} />
          <path d="M13.8 8.2L5.8 14.2" strokeOpacity={0.55} />
          <path d="M3.6 14.6L16.4 14.6" strokeOpacity={0.45} />
        </>
      );

    case 'mypaint-natural-media':
      // Natural brush ferrule angled above expressive tapered sweep
      return (
        <>
          <path d="M14.2 3.2L16.8 5.8L9.6 13L7 10.4L14.2 3.2Z" />
          <path d="M7 10.4C4.8 11.2 3.4 13.4 3.2 16.4C6.2 16.2 8.4 14.8 9.6 13" fill="currentColor" fillOpacity={0.2} />
          <path d="M11.8 16.6H16.6" strokeOpacity={0.6} />
        </>
      );

    case 'textiles-knits-weaves':
      // Interlocking knitted V-stitch chevron rows
      return (
        <>
          <path d="M3.6 5.2L6.8 9.2L10 5.2L13.2 9.2L16.4 5.2" />
          <path d="M3.6 10.4L6.8 14.4L10 10.4L13.2 14.4L16.4 10.4" />
          <path d="M6.8 9.2V16.6" strokeOpacity={0.45} />
          <path d="M13.2 9.2V16.6" strokeOpacity={0.45} />
        </>
      );

    case 'stone-wood-materials':
      // Stepped woodgrain and mineral block slab
      return (
        <>
          <rect x="3.2" y="3.4" width="13.6" height="13.2" rx="1.6" />
          <path d="M3.2 8.4C6.2 7.2 9.8 9.6 13.2 8.2C14.6 7.7 15.8 7.9 16.8 8.3" strokeOpacity={0.75} />
          <path d="M3.2 12.6C6.6 13.8 10.4 11.2 16.8 12.4" strokeOpacity={0.6} />
          <circle cx="8.2" cy="10.5" r="0.9" fill="currentColor" stroke="none" />
        </>
      );

    case 'scifi-circuit-tech':
      // PCB orthogonal circuit trace with round via nodes
      return (
        <>
          <path d="M3.2 5.4H8.4L10.6 7.6V12.4L12.8 14.6H16.8" />
          <path d="M3.2 14.6H6.8L8.8 12.6" />
          <path d="M12.2 5.4H16.8" />
          <circle cx="3.2" cy="5.4" r="1.15" fill="currentColor" stroke="none" />
          <circle cx="16.8" cy="14.6" r="1.15" fill="currentColor" stroke="none" />
          <circle cx="12.2" cy="5.4" r="1.15" />
          <circle cx="3.2" cy="14.6" r="1.15" />
        </>
      );

    case 'cosmic-weather-particles':
      // Connected constellation star network with crisp satellite dots
      return (
        <>
          <path d="M4.2 6.4L9.2 4.4L15 8.8L12.4 15.4L5.6 13.2L4.2 6.4Z" strokeOpacity={0.65} />
          <circle cx="4.2" cy="6.4" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="9.2" cy="4.4" r="1.0" fill="currentColor" stroke="none" />
          <circle cx="15" cy="8.8" r="1.35" fill="currentColor" stroke="none" />
          <circle cx="12.4" cy="15.4" r="1.0" fill="currentColor" stroke="none" />
          <circle cx="5.6" cy="13.2" r="1.0" fill="currentColor" stroke="none" />
        </>
      );

    default:
      return <circle cx="10" cy="10" r="6" />;
  }
}
