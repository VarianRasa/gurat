import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { cleanup, render, screen } from '@testing-library/react';
import { buildStrokeGeometry } from '../../../src/engine/brushes/StrokeGeometryBuilder';
import {
  createDefaultMaterial,
  type FillPolygonData,
  type GroupData,
  type StrokeData,
} from '../../../src/engine/core/types';
import {
  exportSceneToOBJPackage,
  sanitizeObjFileBase,
} from '../../../src/engine/export/ObjExporter';
import { buildFillGeometry } from '../../../src/engine/fills/FillGeometryBuilder';
import { generateShapeStrokePoints } from '../../../src/engine/tools/DrawShapeMath';
import { ExportModal } from '../../../src/ui/components/ExportModal';

function makeSyntheticIsometricCorner() {
  const group: GroupData = {
    id: 'group-1',
    name: 'Group 1',
    color: '#3b82f6',
    visible: true,
    locked: false,
    parentId: null,
    opacity: 1,
    isReference: false,
  };

  // Synthetic 4 connected black outline lines forming a closed square + cyan interior fill
  const blackMat = { ...createDefaultMaterial(), color: '#14161a', opacity: 1, mode: 'shaded' as const };
  const cyanMat = { ...createDefaultMaterial(), color: '#00bcd4', opacity: 1, mode: 'shaded' as const };
  const glowMat = { ...createDefaultMaterial(), color: '#ff00aa', opacity: 0.75, mode: 'glow' as const };

  const corners: Array<[number, number, number]> = [
    [-1, -1, 0],
    [1, -1, 0],
    [1, 1, 0],
    [-1, 1, 0],
  ];

  const strokes: StrokeData[] = corners.map((start, idx) => {
    const end = corners[(idx + 1) % 4];
    return {
      id: `outline-${idx + 1}`,
      groupId: group.id,
      guideId: null,
      brushId: 'technical-pen',
      size: 0.032,
      material: blackMat,
      points: generateShapeStrokePoints('line', start, end, [0, 0, 1]),
    };
  });

  // Add a translucent glow accent stroke to test emissive Ke + opacity d/Tr
  strokes.push({
    id: 'glow-accent',
    groupId: group.id,
    guideId: null,
    brushId: 'technical-pen',
    size: 0.025,
    material: glowMat,
    points: generateShapeStrokePoints('line', [-0.5, 0.5, 0.02], [0.5, 0.5, 0.02], [0, 0, 1]),
  });

  const fill: FillPolygonData = {
    id: 'fill-cyan',
    groupId: group.id,
    guideId: null,
    canvasId: null,
    canvasLayerId: null,
    planeOrigin: [0, 0, 0],
    planeNormal: [0, 0, 1],
    planeTangent: [1, 0, 0],
    contour: [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ],
    material: cyanMat,
  };

  const strokeMeshes = new Map<string, THREE.Mesh>();
  for (const s of strokes) {
    strokeMeshes.set(s.id, new THREE.Mesh(buildStrokeGeometry(s), new THREE.MeshStandardMaterial()));
  }
  const fillMesh = new THREE.Mesh(buildFillGeometry(fill), new THREE.MeshStandardMaterial());

  return {
    groups: [group],
    strokes,
    fills: [fill],
    strokeMeshes,
    fillMesh,
    dispose: () => {
      for (const m of strokeMeshes.values()) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
      fillMesh.geometry.dispose();
      (fillMesh.material as THREE.Material).dispose();
    },
  };
}

describe('Wavefront OBJ + MTL color & material export (Blender / Maya / 3D Viewer workflow)', () => {
  afterEach(() => {
    cleanup();
  });

  it('sanitizes whitespace out of OBJ/MTL filenames so mtllib never splits in Maya/Blender', () => {
    expect(sanitizeObjFileBase('Isometric Corner')).toBe('Isometric_Corner');
    expect(sanitizeObjFileBase('  My Sketch (v2)  ')).toBe('My_Sketch_v2');
    expect(sanitizeObjFileBase('CON')).toBe('gurat_CON');
    expect(sanitizeObjFileBase('')).toBe('gurat_sketch');
  });

  it('exports matching .obj + .mtl with exact sRGB Kd/Ke/d colors and round-trips through Three.js MTLLoader + OBJLoader', () => {
    const scene = makeSyntheticIsometricCorner();
    try {
      const pkg = exportSceneToOBJPackage(
        scene.strokes,
        scene.groups,
        (id) => scene.strokeMeshes.get(id),
        scene.fills,
        (id) => (id === 'fill-cyan' ? scene.fillMesh : undefined),
        'Synthetic Isometric Corner',
      );

      expect(pkg.objFileName).toBe('Synthetic_Isometric_Corner.obj');
      expect(pkg.mtlFileName).toBe('Synthetic_Isometric_Corner.mtl');
      // 3 deduplicated materials: black outline (shared by 4 strokes), cyan fill, translucent magenta glow
      expect(pkg.materialCount).toBe(3);

      // OBJ references the exact whitespace-free companion .mtl and assigns materials
      expect(pkg.obj).toContain('mtllib Synthetic_Isometric_Corner.mtl');
      expect(pkg.obj).toContain('usemtl mat_14161a_shaded');
      expect(pkg.obj).toContain('usemtl mat_00bcd4_shaded');
      expect(pkg.obj).toContain('usemtl mat_ff00aa_glow_a75');

      // MTL defines standard diffuse Kd (sRGB), emissive Ke for glow, and opacity d/Tr
      expect(pkg.mtl).toContain('newmtl mat_14161a_shaded');
      expect(pkg.mtl).toMatch(/Kd 0\.0784\d 0\.0862\d 0\.1019\d/);
      expect(pkg.mtl).toContain('newmtl mat_00bcd4_shaded');
      expect(pkg.mtl).toMatch(/Kd 0 0\.7372\d 0\.8313\d/);
      expect(pkg.mtl).toContain('newmtl mat_ff00aa_glow_a75');
      expect(pkg.mtl).toContain('Ke 1 0 0.66667');
      expect(pkg.mtl).toContain('d 0.75');
      expect(pkg.mtl).toContain('Tr 0.25');

      // Real round-trip parse with Three.js MTLLoader + OBJLoader (same Wavefront spec used by Blender/Maya)
      const mtlLoader = new MTLLoader();
      const materialCreator = mtlLoader.parse(pkg.mtl, '');
      materialCreator.preload();

      const objLoader = new OBJLoader();
      objLoader.setMaterials(materialCreator);
      const parsedGroup = objLoader.parse(pkg.obj);

      const loadedMaterials = new Map<string, THREE.MeshPhongMaterial>();
      parsedGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            if (mat instanceof THREE.MeshPhongMaterial) {
              loadedMaterials.set(mat.name, mat);
            }
          }
        }
      });

      const cyanLoaded = loadedMaterials.get('mat_00bcd4_shaded');
      const blackLoaded = loadedMaterials.get('mat_14161a_shaded');
      const glowLoaded = loadedMaterials.get('mat_ff00aa_glow_a75');
      expect(cyanLoaded).toBeDefined();
      expect(blackLoaded).toBeDefined();
      expect(glowLoaded).toBeDefined();

      // Verify exact color preservation after Wavefront MTL load
      const rgb = { r: 0, g: 0, b: 0 };
      cyanLoaded!.color.getRGB(rgb, THREE.SRGBColorSpace);
      expect(rgb.r).toBeCloseTo(0, 2);
      expect(rgb.g).toBeCloseTo(0xbc / 255, 2);
      expect(rgb.b).toBeCloseTo(0xd4 / 255, 2);

      blackLoaded!.color.getRGB(rgb, THREE.SRGBColorSpace);
      expect(rgb.r).toBeCloseTo(0x14 / 255, 2);
      expect(rgb.g).toBeCloseTo(0x16 / 255, 2);
      expect(rgb.b).toBeCloseTo(0x1a / 255, 2);

      expect(glowLoaded!.opacity).toBeCloseTo(0.75, 2);
      expect(glowLoaded!.transparent).toBe(true);
    } finally {
      scene.dispose();
    }
  });

  it('communicates OBJ + MTL folder requirement and GLB single-file recommendation clearly in ExportModal', () => {
    render(
      <ExportModal
        open
        projectName="Isometric Corner"
        bookmarkCount={0}
        strokeCount={4}
        fillCount={1}
        onClose={vi.fn()}
        onExportImage={vi.fn()}
        onExportGLB={vi.fn()}
        onExportOBJ={vi.fn()}
        onSaveGurat={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: /Export OBJ \+ MTL/i })).toBeTruthy();
    expect(screen.getByText(/Keep both in the same folder/i)).toBeTruthy();
    expect(screen.getByText(/best for Windows 3D Viewer/i)).toBeTruthy();
  });
});
