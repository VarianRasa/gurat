import * as THREE from 'three';
import type {
  FillPolygonData,
  GroupData,
  StrokeData,
  StrokeMaterialConfig,
} from '../core/types';
import type { ExtraExportMesh } from './SceneExporter';

export interface ObjExportPackage {
  obj: string;
  mtl: string;
  objFileName: string;
  mtlFileName: string;
  materialCount: number;
}

const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const _tmpColor = new THREE.Color();
const _tmpRgb = { r: 0, g: 0, b: 0 };

function hasExportableGeometry(geometry: THREE.BufferGeometry): boolean {
  const positionAttr = geometry.getAttribute('position');
  if (!positionAttr || positionAttr.count === 0) {
    return false;
  }
  if (geometry.index && geometry.index.count === 0) {
    return false;
  }
  if (geometry.drawRange.count === 0) {
    return false;
  }
  return true;
}

function isObjectEffectivelyVisible(obj: THREE.Object3D): boolean {
  let current: THREE.Object3D | null = obj;
  while (current !== null) {
    if (!current.visible) return false;
    current = current.parent;
  }
  return true;
}

function sanitizeObjName(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, '_').replace(/[^\w.-]/g, '_');
  return cleaned.length > 0 ? cleaned : 'Group';
}

/**
 * Produces a whitespace-free filename base safe for both Windows/macOS/Linux and
 * Wavefront OBJ `mtllib <file>.mtl` directives (which split on spaces in Maya/Blender).
 */
export function sanitizeObjFileBase(raw: string | undefined): string {
  const cleaned = (raw ?? '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '');
  const base = cleaned.length > 0 ? cleaned : 'gurat_sketch';
  return WINDOWS_RESERVED_NAMES.test(base) ? `gurat_${base}` : base;
}

function formatNum(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.abs(value) < 1e-8 ? 0 : value;
  return rounded.toFixed(5).replace(/\.?0+$/, '') || '0';
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 1;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function formatFaceVertex(vIdx: number, vtIdx: number | null, vnIdx: number | null): string {
  if (vtIdx !== null && vnIdx !== null) return `${vIdx}/${vtIdx}/${vnIdx}`;
  if (vtIdx === null && vnIdx !== null) return `${vIdx}//${vnIdx}`;
  if (vtIdx !== null) return `${vIdx}/${vtIdx}`;
  return `${vIdx}`;
}

interface MtlEntry {
  name: string;
  r: number;
  g: number;
  b: number;
  opacity: number;
  mode: StrokeMaterialConfig['mode'];
}

function resolveMaterialSrgb(config: StrokeMaterialConfig): {
  hex: string;
  r: number;
  g: number;
  b: number;
} {
  try {
    _tmpColor.set(config.color || '#1e293b');
  } catch {
    _tmpColor.set('#1e293b');
  }
  _tmpColor.getRGB(_tmpRgb, THREE.SRGBColorSpace);
  const r = clamp01(_tmpRgb.r);
  const g = clamp01(_tmpRgb.g);
  const b = clamp01(_tmpRgb.b);
  const hex =
    Math.round(r * 255).toString(16).padStart(2, '0') +
    Math.round(g * 255).toString(16).padStart(2, '0') +
    Math.round(b * 255).toString(16).padStart(2, '0');
  return { hex, r, g, b };
}

function buildMtlText(materials: MtlEntry[]): string {
  const lines: string[] = ['# Gurat Wavefront MTL Material Library'];
  for (const mat of materials) {
    lines.push('');
    lines.push(`newmtl ${mat.name}`);
    const isUnlit = mat.mode === 'shadeless' || mat.mode === 'glow';
    const isGlass = mat.mode === 'glass';
    const ambientMul = isUnlit ? 0 : isGlass ? 0.08 : 0.12;
    lines.push(
      `Ka ${formatNum(mat.r * ambientMul)} ${formatNum(mat.g * ambientMul)} ${formatNum(mat.b * ambientMul)}`,
    );
    lines.push(`Kd ${formatNum(mat.r)} ${formatNum(mat.g)} ${formatNum(mat.b)}`);
    if (isGlass) {
      lines.push('Ks 0.9 0.95 1');
      lines.push('Ns 250');
      lines.push('Ni 1.5');
    } else if (isUnlit) {
      lines.push('Ks 0 0 0');
      lines.push('Ns 1');
    } else {
      lines.push('Ks 0.04 0.04 0.04');
      lines.push('Ns 32');
    }
    if (mat.mode === 'glow') {
      lines.push(`Ke ${formatNum(mat.r)} ${formatNum(mat.g)} ${formatNum(mat.b)}`);
    } else {
      lines.push('Ke 0 0 0');
    }
    const effectiveOpacity = isGlass ? Math.min(mat.opacity, 0.42) : mat.opacity;
    lines.push(`d ${formatNum(effectiveOpacity)}`);
    if (effectiveOpacity < 0.999) {
      lines.push(`Tr ${formatNum(1 - effectiveOpacity)}`);
    }
    lines.push(`illum ${isGlass ? 4 : isUnlit ? 1 : 2}`);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Exports visible Gurat strokes and fills as a paired Wavefront `.obj` + `.mtl` package
 * preserving diffuse colors, opacity, and emissive glow for Blender, Maya, and 3D viewers.
 */
export function exportSceneToOBJPackage(
  strokes: StrokeData[],
  groups: GroupData[],
  getMesh: (id: string) => THREE.Mesh | undefined,
  fills?: FillPolygonData[],
  getFillMesh?: (id: string) => THREE.Mesh | undefined,
  fileBaseName = 'gurat_sketch',
  extraMeshes?: ExtraExportMesh[],
  unitComment?: string,
): ObjExportPackage {
  const safeBase = sanitizeObjFileBase(fileBaseName);
  const objFileName = `${safeBase}.obj`;
  const mtlFileName = `${safeBase}.mtl`;

  const visibleGroups = groups.filter((g) => g.visible);
  const visibleGroupIds = new Set(visibleGroups.map((g) => g.id));
  const meshesByGroup = new Map<
    string,
    Array<{ name: string; mesh: THREE.Mesh; material: StrokeMaterialConfig }>
  >();

  for (const stroke of strokes) {
    if (!visibleGroupIds.has(stroke.groupId)) continue;
    const sourceMesh = getMesh(stroke.id);
    if (!sourceMesh || !isObjectEffectivelyVisible(sourceMesh)) continue;
    if (!hasExportableGeometry(sourceMesh.geometry)) continue;
    let list = meshesByGroup.get(stroke.groupId);
    if (!list) {
      list = [];
      meshesByGroup.set(stroke.groupId, list);
    }
    list.push({ name: stroke.id, mesh: sourceMesh, material: stroke.material });
  }

  if (fills && getFillMesh) {
    for (const fill of fills) {
      if (!visibleGroupIds.has(fill.groupId)) continue;
      const sourceMesh = getFillMesh(fill.id);
      if (!sourceMesh || !isObjectEffectivelyVisible(sourceMesh)) continue;
      if (!hasExportableGeometry(sourceMesh.geometry)) continue;
      let list = meshesByGroup.get(fill.groupId);
      if (!list) {
        list = [];
        meshesByGroup.set(fill.groupId, list);
      }
      list.push({ name: fill.id, mesh: sourceMesh, material: fill.material });
    }
  }

  const extraFallbackList: Array<{ name: string; mesh: THREE.Mesh; material: StrokeMaterialConfig }> = [];
  if (extraMeshes && extraMeshes.length > 0) {
    const knownGroupIds = new Set(groups.map((g) => g.id));
    for (const extra of extraMeshes) {
      if (knownGroupIds.has(extra.groupId) && !visibleGroupIds.has(extra.groupId)) continue;
      if (!isObjectEffectivelyVisible(extra.mesh)) continue;
      if (!hasExportableGeometry(extra.mesh.geometry)) continue;
      if (visibleGroupIds.has(extra.groupId)) {
        let list = meshesByGroup.get(extra.groupId);
        if (!list) {
          list = [];
          meshesByGroup.set(extra.groupId, list);
        }
        list.push({ name: extra.name, mesh: extra.mesh, material: extra.material });
      } else {
        extraFallbackList.push({ name: extra.name, mesh: extra.mesh, material: extra.material });
      }
    }
  }

  const mtlByKey = new Map<string, MtlEntry>();
  const mtlList: MtlEntry[] = [];

  const registerMaterial = (config: StrokeMaterialConfig): string => {
    const { hex, r, g, b } = resolveMaterialSrgb(config);
    const opacity = clamp01(config.opacity);
    const alphaPct = Math.round(opacity * 100);
    const mode = config.mode ?? 'shaded';
    const key = `${hex}_${mode}_${alphaPct}`;
    const existing = mtlByKey.get(key);
    if (existing) return existing.name;
    const alphaSuffix = alphaPct < 100 ? `_a${alphaPct}` : '';
    const name = `mat_${hex}_${mode}${alphaSuffix}`;
    const entry: MtlEntry = { name, r, g, b, opacity, mode };
    mtlByKey.set(key, entry);
    mtlList.push(entry);
    return name;
  };

  const bodyLines: string[] = [];
  let vertexOffset = 1;
  let uvOffset = 1;
  let normalOffset = 1;
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3();
  let activeMaterialName: string | null = null;

  const exportGroups =
    extraFallbackList.length > 0
      ? [
          ...visibleGroups,
          { id: '__studio_objects__', name: 'StudioObjects', visible: true } as GroupData,
        ]
      : visibleGroups;
  if (extraFallbackList.length > 0) {
    meshesByGroup.set('__studio_objects__', extraFallbackList);
  }

  for (const group of exportGroups) {
    const entries = meshesByGroup.get(group.id);
    if (!entries || entries.length === 0) continue;

    bodyLines.push(`o ${sanitizeObjName(group.name || group.id)}`);
    activeMaterialName = null;

    for (const { mesh, material } of entries) {
      const geometry = mesh.geometry;
      const posAttr = geometry.getAttribute('position');
      if (!posAttr || posAttr.count === 0) continue;

      const normAttr = geometry.getAttribute('normal');
      const uvAttr = geometry.getAttribute('uv');
      const hasNormals = Boolean(normAttr && normAttr.count >= posAttr.count);
      const hasUvs = Boolean(uvAttr && uvAttr.count >= posAttr.count);

      mesh.updateWorldMatrix(true, false);
      const matrixWorld = mesh.matrixWorld;
      normalMatrix.getNormalMatrix(matrixWorld);

      const vertCount = posAttr.count;
      for (let i = 0; i < vertCount; i++) {
        v.fromBufferAttribute(posAttr, i).applyMatrix4(matrixWorld);
        bodyLines.push(`v ${formatNum(v.x)} ${formatNum(v.y)} ${formatNum(v.z)}`);
      }

      if (hasUvs && uvAttr) {
        for (let i = 0; i < vertCount; i++) {
          bodyLines.push(`vt ${formatNum(uvAttr.getX(i))} ${formatNum(uvAttr.getY(i))}`);
        }
      }

      if (hasNormals && normAttr) {
        for (let i = 0; i < vertCount; i++) {
          n.fromBufferAttribute(normAttr, i).applyMatrix3(normalMatrix);
          if (n.lengthSq() > 1e-12) {
            n.normalize();
          }
          bodyLines.push(`vn ${formatNum(n.x)} ${formatNum(n.y)} ${formatNum(n.z)}`);
        }
      }

      const matName = registerMaterial(material);
      if (matName !== activeMaterialName) {
        bodyLines.push(`usemtl ${matName}`);
        activeMaterialName = matName;
      }

      const index = geometry.index;
      const drawStart = Math.max(0, geometry.drawRange.start);
      const maxElements = index ? index.count : vertCount;
      const drawEnd = Number.isFinite(geometry.drawRange.count)
        ? Math.min(maxElements, drawStart + Math.max(0, geometry.drawRange.count))
        : maxElements;

      for (let i = drawStart; i + 2 < drawEnd; i += 3) {
        const a = index ? index.getX(i) : i;
        const b = index ? index.getX(i + 1) : i + 1;
        const c = index ? index.getX(i + 2) : i + 2;
        if (a === b || b === c || a === c) continue;
        if (a >= vertCount || b >= vertCount || c >= vertCount) continue;

        const va = formatFaceVertex(
          vertexOffset + a,
          hasUvs ? uvOffset + a : null,
          hasNormals ? normalOffset + a : null,
        );
        const vb = formatFaceVertex(
          vertexOffset + b,
          hasUvs ? uvOffset + b : null,
          hasNormals ? normalOffset + b : null,
        );
        const vc = formatFaceVertex(
          vertexOffset + c,
          hasUvs ? uvOffset + c : null,
          hasNormals ? normalOffset + c : null,
        );
        bodyLines.push(`f ${va} ${vb} ${vc}`);
      }

      vertexOffset += vertCount;
      if (hasUvs) uvOffset += vertCount;
      if (hasNormals) normalOffset += vertCount;
    }
  }

  const headerLines = ['# Gurat Wavefront OBJ Export'];
  if (unitComment && unitComment.trim().length > 0) {
    headerLines.push(`# ${unitComment.trim().replace(/[\r\n]+/g, ' ')}`);
  }
  if (mtlList.length > 0) {
    headerLines.push(`mtllib ${mtlFileName}`);
  }

  return {
    obj: `${[...headerLines, ...bodyLines].join('\n')}\n`,
    mtl: buildMtlText(mtlList),
    objFileName,
    mtlFileName,
    materialCount: mtlList.length,
  };
}

export function exportSceneToOBJ(
  strokes: StrokeData[],
  groups: GroupData[],
  getMesh: (id: string) => THREE.Mesh | undefined,
  fills?: FillPolygonData[],
  getFillMesh?: (id: string) => THREE.Mesh | undefined,
  fileBaseName = 'gurat_sketch',
  extraMeshes?: ExtraExportMesh[],
  unitComment?: string,
): string {
  return exportSceneToOBJPackage(
    strokes,
    groups,
    getMesh,
    fills,
    getFillMesh,
    fileBaseName,
    extraMeshes,
    unitComment,
  ).obj;
}
