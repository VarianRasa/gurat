import * as THREE from 'three';
import type { FillPolygonData, GroupData, StrokeData } from '../core/types';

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

function formatNum(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.abs(value) < 1e-8 ? 0 : value;
  return rounded.toFixed(5).replace(/\.?0+$/, '') || '0';
}

function formatFaceVertex(vIdx: number, vtIdx: number | null, vnIdx: number | null): string {
  if (vtIdx !== null && vnIdx !== null) return `${vIdx}/${vtIdx}/${vnIdx}`;
  if (vtIdx === null && vnIdx !== null) return `${vIdx}//${vnIdx}`;
  if (vtIdx !== null) return `${vIdx}/${vtIdx}`;
  return `${vIdx}`;
}

export function exportSceneToOBJ(
  strokes: StrokeData[],
  groups: GroupData[],
  getMesh: (id: string) => THREE.Mesh | undefined,
  fills?: FillPolygonData[],
  getFillMesh?: (id: string) => THREE.Mesh | undefined,
): string {
  const lines: string[] = ['# Gurat Wavefront OBJ Export'];

  const visibleGroups = groups.filter((g) => g.visible);
  const visibleGroupIds = new Set(visibleGroups.map((g) => g.id));
  const meshesByGroup = new Map<string, Array<{ name: string; mesh: THREE.Mesh }>>();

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
    list.push({ name: stroke.id, mesh: sourceMesh });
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
      list.push({ name: fill.id, mesh: sourceMesh });
    }
  }

  let vertexOffset = 1;
  let uvOffset = 1;
  let normalOffset = 1;
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3();

  for (const group of visibleGroups) {
    const entries = meshesByGroup.get(group.id);
    if (!entries || entries.length === 0) continue;

    lines.push(`o ${sanitizeObjName(group.name || group.id)}`);

    for (const { mesh } of entries) {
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
        lines.push(`v ${formatNum(v.x)} ${formatNum(v.y)} ${formatNum(v.z)}`);
      }

      if (hasUvs && uvAttr) {
        for (let i = 0; i < vertCount; i++) {
          lines.push(`vt ${formatNum(uvAttr.getX(i))} ${formatNum(uvAttr.getY(i))}`);
        }
      }

      if (hasNormals && normAttr) {
        for (let i = 0; i < vertCount; i++) {
          n.fromBufferAttribute(normAttr, i).applyMatrix3(normalMatrix);
          if (n.lengthSq() > 1e-12) {
            n.normalize();
          }
          lines.push(`vn ${formatNum(n.x)} ${formatNum(n.y)} ${formatNum(n.z)}`);
        }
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
        lines.push(`f ${va} ${vb} ${vc}`);
      }

      vertexOffset += vertCount;
      if (hasUvs) uvOffset += vertCount;
      if (hasNormals) normalOffset += vertCount;
    }
  }

  return `${lines.join('\n')}\n`;
}
