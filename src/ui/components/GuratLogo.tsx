import type { AppearanceLogoStyle } from '../appearance/AppearanceSettings';
import { useGuratStore } from '../store/useGuratStore';

export interface GuratLogoProps {
  /** Pixel size of the square emblem (default 32). */
  size?: number;
  /** Optional explicit override; defaults to the user's Appearance > Brand Logo style. */
  variant?: AppearanceLogoStyle;
  /** Optional extra class names. */
  className?: string;
  /** Accessible alt text (leave empty when placed beside visible "Gurat" text). */
  alt?: string;
}

/**
 * Responsive Gurat Mascot brand emblem with full-bleed royal blue (default),
 * transparent cutout (no background), and theme-surface variants.
 */
export function GuratLogo({
  size = 32,
  variant,
  className = '',
  alt = 'Gurat',
}: GuratLogoProps) {
  const storedStyle = useGuratStore((s) => s.appearanceSettings.logoStyle);
  const styleMode: AppearanceLogoStyle = variant ?? storedStyle ?? 'blue';
  const useHiRes = size > 72;

  const src =
    styleMode === 'blue'
      ? useHiRes
        ? '/logo-blue.png'
        : '/logo-blue-128.png'
      : useHiRes
        ? '/logo-mark.png'
        : '/logo-mark-128.png';

  const frameClass =
    styleMode === 'transparent'
      ? 'bg-transparent'
      : styleMode === 'surface'
        ? 'bg-[var(--studio-surface-subtle)] ring-1 ring-inset ring-[var(--studio-border)]'
        : 'bg-[#2048aa] ring-1 ring-inset ring-black/10';

  const shapeClass = styleMode === 'transparent' ? '' : 'rounded-full overflow-hidden';

  return (
    <span
      data-testid="gurat-brand-logo"
      data-logo-style={styleMode}
      style={{ width: size, height: size }}
      className={`relative inline-flex shrink-0 items-center justify-center select-none ${shapeClass} ${frameClass} ${className}`}
    >
      <img
        src={src}
        alt={alt}
        width={size}
        height={size}
        decoding="async"
        draggable={false}
        className="h-full w-full object-cover object-top"
      />
    </span>
  );
}
