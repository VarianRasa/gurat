import * as THREE from 'three';
import type {
  AssetDefinitionData,
  AssetInstanceData,
  MeasurementConfig,
  Vec3,
} from '../core/types';

/**
 * R3.3: Original procedural starter real-scale assets (zero external copyrighted models).
 * All physical dimensions are stored in real meters so placing them in a calibrated room preserves exact proportions.
 */
export const STARTER_ASSET_DEFINITIONS: readonly AssetDefinitionData[] = Object.freeze([
  Object.freeze({
    id: 'asset-cafe-chair',
    name: 'Cafe Chair (45 x 45 x 82 cm)',
    category: 'furniture',
    widthMeters: 0.45,
    depthMeters: 0.45,
    heightMeters: 0.82,
    sourceAttribution: 'Gurat Original Parametric Furniture',
    license: 'CC0 / Built-in',
    triangleCount: 72,
    primitiveRecipe: 'chair',
    color: '#9a6b43',
  }),
  Object.freeze({
    id: 'asset-cafe-table',
    name: 'Cafe Table (80 x 80 x 75 cm)',
    category: 'furniture',
    widthMeters: 0.8,
    depthMeters: 0.8,
    heightMeters: 0.75,
    sourceAttribution: 'Gurat Original Parametric Furniture',
    license: 'CC0 / Built-in',
    triangleCount: 60,
    primitiveRecipe: 'table',
    color: '#b58454',
  }),
  Object.freeze({
    id: 'asset-pendant-lamp',
    name: 'Pendant Lamp (35 x 35 x 45 cm)',
    category: 'lighting',
    widthMeters: 0.35,
    depthMeters: 0.35,
    heightMeters: 0.45,
    sourceAttribution: 'Gurat Original Parametric Lighting',
    license: 'CC0 / Built-in',
    triangleCount: 48,
    primitiveRecipe: 'lamp',
    color: '#f59e0b',
  }),
  Object.freeze({
    id: 'asset-potted-plant',
    name: 'Potted Plant (50 x 50 x 120 cm)',
    category: 'vegetation',
    widthMeters: 0.5,
    depthMeters: 0.5,
    heightMeters: 1.2,
    sourceAttribution: 'Gurat Original Parametric Vegetation',
    license: 'CC0 / Built-in',
    triangleCount: 64,
    primitiveRecipe: 'plant',
    color: '#2e7d32',
  }),
  Object.freeze({
    id: 'asset-double-bed',
    name: 'Double Bed (180 x 200 x 55 cm)',
    category: 'furniture',
    widthMeters: 1.8,
    depthMeters: 2.0,
    heightMeters: 0.55,
    sourceAttribution: 'Gurat Original Parametric Furniture',
    license: 'CC0 / Built-in',
    triangleCount: 36,
    primitiveRecipe: 'bed',
    color: '#cbd5e1',
  }),
]);

export function checkAssetFitsRoomFootprint(
  def: AssetDefinitionData,
  roomWidthMeters: number,
  roomDepthMeters: number,
): { fits: boolean; warning: string | null } {
  // Never auto-shrink assets; warn honestly if wider/deeper than the room!
  if (def.widthMeters > roomWidthMeters || def.depthMeters > roomDepthMeters) {
    return {
      fits: false,
      warning: `"${def.name}" (${def.widthMeters} x ${def.depthMeters} m) is larger than the target room (${roomWidthMeters} x ${roomDepthMeters} m). Kept at real scale.`,
    };
  }
  return { fits: true, warning: null };
}

function appendBox(
  positions: number[],
  cx: number,
  cy: number,
  cz: number,
  w: number,
  h: number,
  d: number,
): void {
  const geo = new THREE.BoxGeometry(w, h, d);
  const nonIdx = geo.toNonIndexed();
  const attr = nonIdx.getAttribute('position');
  for (let i = 0; i < attr.count; i++) {
    positions.push(attr.getX(i) + cx, attr.getY(i) + cy, attr.getZ(i) + cz);
  }
  nonIdx.dispose();
  geo.dispose();
}

/**
 * Builds clean real-scale geometry for an AssetDefinitionData (either procedural furniture/lamp/plant
 * or imported real-scale positions/indices) converted cleanly via `metersPerWorldUnit`.
 */
export function buildAssetDefinitionGeometry(
  def: AssetDefinitionData,
  measurement?: MeasurementConfig,
): THREE.BufferGeometry {
  const mPerUnit =
    measurement?.calibrated && measurement.metersPerWorldUnit > 0
      ? measurement.metersPerWorldUnit
      : 1;

  if (def.positions && def.positions.length >= 9) {
    const scaled = new Float32Array(def.positions.length);
    for (let i = 0; i < def.positions.length; i++) {
      scaled[i] = def.positions[i] / mPerUnit;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(scaled, 3));
    if (def.indices && def.indices.length >= 3) {
      geo.setIndex(def.indices);
    }
    geo.computeVertexNormals();
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return geo;
  }

  const w = def.widthMeters / mPerUnit;
  const d = def.depthMeters / mPerUnit;
  const h = def.heightMeters / mPerUnit;
  const positions: number[] = [];

  if (def.primitiveRecipe === 'chair') {
    const seatH = h * 0.54;
    const legW = w * 0.1;
    appendBox(positions, 0, seatH, 0, w, h * 0.06, d);
    appendBox(positions, 0, h * 0.77, -d * 0.45, w, h * 0.46, d * 0.1);
    const ox = w * 0.42;
    const oz = d * 0.42;
    appendBox(positions, -ox, seatH * 0.5, -oz, legW, seatH, legW);
    appendBox(positions, ox, seatH * 0.5, -oz, legW, seatH, legW);
    appendBox(positions, -ox, seatH * 0.5, oz, legW, seatH, legW);
    appendBox(positions, ox, seatH * 0.5, oz, legW, seatH, legW);
  } else if (def.primitiveRecipe === 'table') {
    const topThick = h * 0.07;
    const legW = w * 0.08;
    appendBox(positions, 0, h - topThick * 0.5, 0, w, topThick, d);
    const ox = w * 0.42;
    const oz = d * 0.42;
    const legH = h - topThick;
    appendBox(positions, -ox, legH * 0.5, -oz, legW, legH, legW);
    appendBox(positions, ox, legH * 0.5, -oz, legW, legH, legW);
    appendBox(positions, -ox, legH * 0.5, oz, legW, legH, legW);
    appendBox(positions, ox, legH * 0.5, oz, legW, legH, legW);
  } else if (def.primitiveRecipe === 'plant') {
    appendBox(positions, 0, h * 0.18, 0, w * 0.62, h * 0.36, d * 0.62);
    appendBox(positions, 0, h * 0.66, 0, w, h * 0.64, d);
  } else if (def.primitiveRecipe === 'bed') {
    appendBox(positions, 0, h * 0.38, 0, w, h * 0.76, d);
    appendBox(positions, 0, h * 0.75, -d * 0.45, w, h * 0.9, d * 0.1);
  } else {
    appendBox(positions, 0, h * 0.5, 0, w, h, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * R3.3: Clones an AssetDefinition to unlink a single AssetInstance so future edits to the original
 * definition no longer affect the unlinked instance.
 */
export function unlinkAssetInstance(
  instance: AssetInstanceData,
  definitions: ReadonlyArray<AssetDefinitionData>,
): { newDefinition: AssetDefinitionData; updatedInstance: AssetInstanceData } | null {
  const source = definitions.find((d) => d.id === instance.definitionId);
  if (!source) return null;
  const newDefId = `${source.id}-unlinked-${Date.now().toString(36)}`;
  const newDefinition: AssetDefinitionData = {
    ...source,
    id: newDefId,
    name: `${source.name} (Unique)`,
    ...(source.positions ? { positions: [...source.positions] } : {}),
    ...(source.indices ? { indices: [...source.indices] } : {}),
  };
  const updatedInstance: AssetInstanceData = {
    ...instance,
    definitionId: newDefId,
  };
  return { newDefinition, updatedInstance };
}

export function estimateSceneAssetTriangles(
  definitions: ReadonlyArray<AssetDefinitionData>,
  instances: ReadonlyArray<AssetInstanceData>,
): { totalTriangles: number; recommendProxyDuringOrbit: boolean } {
  const byId = new Map(definitions.map((d) => [d.id, d.triangleCount]));
  let totalTriangles = 0;
  for (const inst of instances) {
    if (!inst.visible) continue;
    totalTriangles += byId.get(inst.definitionId) ?? 0;
  }
  return {
    totalTriangles,
    recommendProxyDuringOrbit: totalTriangles > 150_000,
  };
}

export function createAssetInstance(
  def: AssetDefinitionData,
  groupId: string,
  position: Vec3,
  rotationYRad = 0,
): AssetInstanceData {
  return {
    id: `inst-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    definitionId: def.id,
    name: def.name,
    groupId,
    position: [position[0], position[1], position[2]],
    rotation: [0, rotationYRad, 0],
    scale: [1, 1, 1],
    visible: true,
  };
}
