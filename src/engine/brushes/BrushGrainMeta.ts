import type { GrainTextureId } from '../core/types';

const STAMP_TEXTURES: ReadonlySet<GrainTextureId> = new Set<GrainTextureId>([
  'leaf',
  'spray',
  'dot',
  'petal',
  'bubble',
  'sparkle',
  'constellation',
  'snowflake',
]);

export function isStampGrainTexture(id: GrainTextureId): boolean {
  return STAMP_TEXTURES.has(id);
}
