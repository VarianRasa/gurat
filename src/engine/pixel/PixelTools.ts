export type PixelTool =
  | 'smudge'
  | 'blur'
  | 'healing'
  | 'clone'
  | 'mixer'
  | 'eraser'
  | 'dodge'
  | 'burn'
  | 'sharpen'
  | 'sponge'
  | 'replace';

export interface PaintSample {
  color: [number, number, number];
  alpha: number;
}

export interface BrushContext {
  source?: PaintSample;
  average?: PaintSample;
  sourceAverage?: PaintSample;
  strength?: number;
  alphaLocked?: boolean;
}

export const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** Colors are scene-linear. Alpha is a separate mask over the original surface. */
export function applyTool(
  tool: PixelTool,
  sample: PaintSample,
  ctx: BrushContext = {},
): PaintSample {
  const strength = clamp(ctx.strength ?? 1);
  if (tool === 'eraser')
    return ctx.alphaLocked ? sample : { ...sample, alpha: sample.alpha * (1 - strength) };
  const { source, average, sourceAverage } = ctx;
  const [r, g, b] = sample.color;
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const color = sample.color.map((value, i) => {
    const src = source?.color[i] ?? value;
    const mean = average?.color[i] ?? value;
    let next = value;
    switch (tool) {
      case 'blur':
        next = mean;
        break;
      case 'sharpen':
        next = value + (value - mean);
        break;
      case 'healing':
        if (source) next = src + mean - (sourceAverage?.color[i] ?? src);
        break;
      case 'clone':
      case 'smudge':
      case 'replace':
        next = src;
        break;
      case 'mixer':
        next = (value + src) / 2;
        break;
      case 'dodge':
        next = value + (1 - value) * 0.25;
        break;
      case 'burn':
        next = value * 0.75;
        break;
      case 'sponge':
        next = luma;
        break;
    }
    return value + (clamp(next) - value) * strength;
  }) as PaintSample['color'];
  const transfer =
    source && !ctx.alphaLocked && ['clone', 'replace', 'mixer', 'smudge'].includes(tool);
  return {
    color,
    alpha: transfer ? sample.alpha + (source.alpha - sample.alpha) * strength : sample.alpha,
  };
}
