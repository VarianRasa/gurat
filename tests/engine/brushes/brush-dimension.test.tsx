import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  getBrushDimensionSupport,
  getBrushNativeDimension,
  resolveBrushPresetForDimension,
} from '../../../src/engine/brushes/BrushDimension';
import {
  BRUSH_PRESETS,
  getBrushPreset,
} from '../../../src/engine/brushes/BrushPresets';
import { buildStrokeGeometry } from '../../../src/engine/brushes/StrokeGeometryBuilder';
import { CommandHistory } from '../../../src/engine/core/CommandHistory';
import { EventBus } from '../../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../../src/engine/core/GuratEngine';
import {
  createDefaultMaterial,
  createDefaultProject,
  type BrushDimensionMode,
  type FillPolygonData,
  type StrokeData,
  type StrokePoint,
} from '../../../src/engine/core/types';
import { CanvasPlaneManager } from '../../../src/engine/canvases/CanvasPlaneManager';
import { exportSceneToOBJ } from '../../../src/engine/export/ObjExporter';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import { StageManager } from '../../../src/engine/stage/StageManager';
import { generateShapeStrokePoints } from '../../../src/engine/tools/DrawShapeMath';
import { splitStrokeByEraser } from '../../../src/engine/tools/EraseMath';
import { createMirroredStroke } from '../../../src/engine/tools/MirrorMath';
import { ToolController } from '../../../src/engine/tools/ToolController';
import {
  deserializeGuratProject,
  serializeGuratProject,
} from '../../../src/storage/GuratSerializer';
import { BrushLibraryPopover } from '../../../src/ui/components/BrushLibraryPopover';
import { BrushSidebar } from '../../../src/ui/components/BrushSidebar';
import { useGuratStore } from '../../../src/ui/store/useGuratStore';

function makePlanarPath(count = 16): StrokePoint[] {
  const pts: StrokePoint[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const x = (t - 0.5) * 3;
    const z = Math.sin(t * Math.PI) * 0.4;
    pts.push({
      position: [x, 0, z],
      normal: [0, 1, 0],
      pressure: 0.85,
      tilt: [0, 0],
      t,
    });
  }
  return pts;
}

function measureNormalExtentY(geometry: THREE.BufferGeometry): number {
  const pos = geometry.getAttribute('position');
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return maxY - minY;
}

function assertOutwardWinding(geometry: THREE.BufferGeometry, label: string): void {
  const pos = geometry.getAttribute('position');
  const norm = geometry.getAttribute('normal');
  const index = geometry.getIndex()!;
  expect(pos.count).toBeGreaterThan(0);
  expect(index.count).toBeGreaterThanOrEqual(3);

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const faceN = new THREE.Vector3();
  const avgN = new THREE.Vector3();
  const nA = new THREE.Vector3();
  const nB = new THREE.Vector3();
  const nC = new THREE.Vector3();

  let aligned = 0;
  const triCount = index.count / 3;
  for (let t = 0; t < triCount; t++) {
    const i0 = index.getX(t * 3);
    const i1 = index.getX(t * 3 + 1);
    const i2 = index.getX(t * 3 + 2);
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    e1.subVectors(b, a);
    e2.subVectors(c, a);
    faceN.crossVectors(e1, e2);
    if (faceN.lengthSq() < 1e-12) {
      aligned++;
      continue;
    }
    faceN.normalize();
    nA.fromBufferAttribute(norm, i0);
    nB.fromBufferAttribute(norm, i1);
    nC.fromBufferAttribute(norm, i2);
    avgN.addVectors(nA, nB).add(nC).normalize();
    if (faceN.dot(avgN) > 0.35) {
      aligned++;
    }
  }
  expect(aligned, `outward winding ${aligned}/${triCount} for ${label}`).toBe(triCount);
}

function makeStroke(
  id: string,
  brushId: string,
  dimensionMode?: BrushDimensionMode,
  size = 0.08,
  points: StrokePoint[] = makePlanarPath(),
): StrokeData {
  return {
    id,
    groupId: 'group-1',
    guideId: null,
    brushId,
    ...(dimensionMode !== undefined ? { dimensionMode } : {}),
    size,
    material: createDefaultMaterial(),
    points,
  };
}

describe('Brush 2D (Flat) / 3D (Volumetric) Dimension Mode', () => {
  it('switches representative brushes across builders cleanly between flat 2D and volumetric 3D while preserving brush character', () => {
    const representativeIds = [
      'technical-pen', // native tube (3D)
      'fine-liner', // native tube (3D)
      'tapered-ink', // native ribbon (2D)
      'graphite-pencil', // native textured-ribbon (2D)
      'calligraphy-ribbon', // native ribbon with nibAngle (2D)
      'chisel-marker', // native bevel-ribbon (3D)
      'dry-bristle', // native multi-bristle (2D)
      'foliage-leaves', // native scatter (2D)
    ];

    // Also include 1 representative from chain-stamp, volumetric-cluster, hull-sculpt, twisted-braid, architectural-extrude
    for (const extraBuilder of [
      'chain-stamp',
      'volumetric-cluster',
      'hull-sculpt',
      'twisted-braid',
      'architectural-extrude',
    ] as const) {
      const found = BRUSH_PRESETS.find((p) => p.builder === extraBuilder);
      if (found) representativeIds.push(found.id);
    }

    for (const brushId of representativeIds) {
      const preset = getBrushPreset(brushId);
      const support = getBrushDimensionSupport(preset);
      expect(support.canToggle, `${brushId} should support 2D/3D toggle`).toBe(true);

      const resolved2D = resolveBrushPresetForDimension(preset, '2d');
      const resolved3D = resolveBrushPresetForDimension(preset, '3d');
      expect(resolved2D.effectiveMode).toBe('2d');
      expect(resolved3D.effectiveMode).toBe('3d');
      // Brush character preserved: grain texture stays identical across 2D and 3D
      expect(resolved2D.preset.grainTextureId).toBe(preset.grainTextureId);
      expect(resolved3D.preset.grainTextureId).toBe(preset.grainTextureId);
      expect(resolved2D.preset.taperStart).toBe(preset.taperStart);
      expect(resolved3D.preset.taperStart).toBe(preset.taperStart);

      const size = 0.08;
      const geo2D = buildStrokeGeometry(makeStroke(`${brushId}-2d`, brushId, '2d', size), preset);
      const geo3D = buildStrokeGeometry(makeStroke(`${brushId}-3d`, brushId, '3d', size), preset);

      assertOutwardWinding(geo2D, `${brushId} (2d)`);
      assertOutwardWinding(geo3D, `${brushId} (3d)`);

      const extent2D = measureNormalExtentY(geo2D);
      const extent3D = measureNormalExtentY(geo3D);

      // 2D flat mode lies tightly on the surface plane (near-zero Y thickness)
      expect(extent2D, `${brushId} 2D normal extent`).toBeLessThan(0.008);
      // 3D volumetric mode has unmistakable depth perpendicular to the drawing plane
      expect(extent3D, `${brushId} 3D normal extent`).toBeGreaterThan(size * 0.35);
      expect(extent3D, `${brushId} 3D > 2D`).toBeGreaterThan(extent2D * 5);

      geo2D.dispose();
      geo3D.dispose();
    }
  });

  it('keeps calligraphy nibAngle character as a 3D bevel-ribbon in 3D mode and works seamlessly on closed shapes', () => {
    const calligraphy = getBrushPreset('calligraphy-ribbon');
    expect(getBrushNativeDimension(calligraphy)).toBe('2d');
    const resolved3D = resolveBrushPresetForDimension(calligraphy, '3d');
    expect(resolved3D.preset.builder).toBe('bevel-ribbon');
    expect(resolved3D.preset.nibAngle).toBe(calligraphy.nibAngle);

    // Closed Circle with Technical Pen in 2D Flat mode vs 3D Volume mode
    const circlePts = generateShapeStrokePoints('circle', [-1, 0, 0], [1, 0, 0], [0, 1, 0]);
    const circle2D = buildStrokeGeometry(makeStroke('c-2d', 'technical-pen', '2d', 0.05, circlePts));
    const circle3D = buildStrokeGeometry(makeStroke('c-3d', 'technical-pen', '3d', 0.05, circlePts));
    assertOutwardWinding(circle2D, 'circle-2d');
    assertOutwardWinding(circle3D, 'circle-3d');
    expect(measureNormalExtentY(circle2D)).toBeLessThan(0.005);
    expect(measureNormalExtentY(circle3D)).toBeGreaterThan(0.08);
    circle2D.dispose();
    circle3D.dispose();
  });

  it('honestly marks harmony-web brushes as 2D-only without breaking geometry', () => {
    const webPreset = BRUSH_PRESETS.find((p) => p.builder === 'harmony-web');
    expect(webPreset).toBeDefined();
    const support = getBrushDimensionSupport(webPreset!);
    expect(support.nativeMode).toBe('2d');
    expect(support.canToggle).toBe(false);
    expect(support.unsupportedReason).toBeTruthy();

    const resolved = resolveBrushPresetForDimension(webPreset!, '3d');
    expect(resolved.effectiveMode).toBe('2d');
    expect(resolved.preset.builder).toBe('harmony-web');

    const geo = buildStrokeGeometry(makeStroke('web-1', webPreset!.id, '3d', 0.05), webPreset!);
    assertOutwardWinding(geo, 'harmony-web-fallback');
    geo.dispose();
  });

  it('preserves legacy strokes with undefined dimensionMode, undo/redo, mirror, eraser, save/load, and OBJ export', () => {
    const history = new CommandHistory();
    const stage = new StageManager();
    const canvases = new CanvasPlaneManager();
    const guides = new GuideManager();
    const strokes = new Map<string, StrokeData>();
    const fills = new Map<string, FillPolygonData>();
    const meshes = new Map<string, THREE.Mesh>();

    const rebuildMesh = (s: StrokeData) => {
      const prev = meshes.get(s.id);
      prev?.geometry.dispose();
      const geo = buildStrokeGeometry(s);
      meshes.set(s.id, new THREE.Mesh(geo, new THREE.MeshBasicMaterial()));
    };

    const tools = new ToolController({
      history,
      stage,
      canvases,
      guides,
      getStrokes: () => strokes,
      addStroke: (s) => {
        strokes.set(s.id, s);
        rebuildMesh(s);
      },
      removeStroke: (id) => {
        strokes.delete(id);
        meshes.get(id)?.geometry.dispose();
        meshes.delete(id);
      },
      replaceStroke: (s) => {
        strokes.set(s.id, s);
        rebuildMesh(s);
      },
      getFills: () => fills,
      addFill: (f) => fills.set(f.id, f),
      removeFill: (id) => fills.delete(id),
      replaceFill: (f) => fills.set(f.id, f),
    });

    try {
      // 1. Legacy stroke (dimensionMode undefined): Technical Pen stays 3D natively
      const legacyTech = makeStroke('legacy-tech', 'technical-pen', undefined, 0.06);
      // 2. Explicit 2D flat Technical Pen stroke
      const flatTech = makeStroke('flat-tech', 'technical-pen', '2d', 0.06);
      // 3. Explicit 3D volumetric Graphite Pencil stroke
      const volPencil = makeStroke('vol-pencil', 'graphite-pencil', '3d', 0.06);

      tools.commitDrawnStroke(legacyTech);
      tools.commitDrawnStroke(flatTech);
      tools.commitDrawnStroke(volPencil);
      expect(strokes.size).toBe(3);

      // Verify Undo & Redo preserve dimensionMode
      expect(history.undo()).toBe(true);
      expect(strokes.has('vol-pencil')).toBe(false);
      expect(history.redo()).toBe(true);
      expect(strokes.get('vol-pencil')?.dimensionMode).toBe('3d');
      expect(strokes.get('flat-tech')?.dimensionMode).toBe('2d');
      expect(strokes.get('legacy-tech')?.dimensionMode).toBeUndefined();

      // Verify Mirror & Eraser split preserve dimensionMode
      const mirrored = createMirroredStroke(
        flatTech,
        { enabled: true, axis: 'x', position: [0, 0, 0], rotation: [0, 0, 0] },
        'flat-tech-m',
      );
      expect(mirrored.dimensionMode).toBe('2d');

      const split = splitStrokeByEraser(volPencil, [0, 0, 0.4], 0.35);
      expect(split && split.length > 0).toBe(true);
      for (const piece of split ?? []) {
        expect(piece.dimensionMode).toBe('3d');
      }

      // Verify Save/Load (.gurat) round-trip preserves explicit 2D, 3D, and legacy undefined
      const baseProject = createDefaultProject('dim-proj', 'Dimension Test');
      const json = serializeGuratProject({
        ...baseProject,
        activeGroupId: stage.getActiveGroupId(),
        groups: stage.getGroups(),
        strokes: Array.from(strokes.values()),
      });
      const parsed = deserializeGuratProject(json);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        const byId = new Map(parsed.project.strokes.map((s) => [s.id, s]));
        expect(byId.get('legacy-tech')?.dimensionMode).toBeUndefined();
        expect(byId.get('flat-tech')?.dimensionMode).toBe('2d');
        expect(byId.get('vol-pencil')?.dimensionMode).toBe('3d');

        // Reloaded meshes retain exact flat vs volumetric thickness
        const reloadedFlatGeo = buildStrokeGeometry(byId.get('flat-tech')!);
        const reloadedVolGeo = buildStrokeGeometry(byId.get('vol-pencil')!);
        const reloadedLegacyGeo = buildStrokeGeometry(byId.get('legacy-tech')!);
        expect(measureNormalExtentY(reloadedFlatGeo)).toBeLessThan(0.005);
        expect(measureNormalExtentY(reloadedVolGeo)).toBeGreaterThan(0.06);
        expect(measureNormalExtentY(reloadedLegacyGeo)).toBeGreaterThan(0.06);
        reloadedFlatGeo.dispose();
        reloadedVolGeo.dispose();
        reloadedLegacyGeo.dispose();
      }

      // Verify OBJ Export succeeds with both 2D and 3D meshes present
      const obj = exportSceneToOBJ(
        Array.from(strokes.values()),
        stage.getGroups(),
        (id) => meshes.get(id),
      );
      expect(obj).toContain('# Gurat Wavefront OBJ Export');
      expect(obj).toContain('\nv ');
      expect(obj).toContain('\nf ');
    } finally {
      for (const m of meshes.values()) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    }
  });
});

describe('Brush 2D/3D Dimension UI controls', () => {
  afterEach(() => {
    cleanup();
  });

  it('exposes quick 2D/3D toggle on BrushSidebar and segmented control with unsupported notice in BrushLibraryPopover', () => {
    const events = new EventBus<GuratEngineEvents>();
    let snapshot: EngineSnapshot = createDefaultEngineSnapshot();
    const emit = (patch: Partial<EngineSnapshot>) => {
      snapshot = { ...snapshot, ...patch };
      events.emit('snapshot', snapshot);
    };
    const mockEngine = {
      events,
      getSnapshot: () => snapshot,
      setBrush: vi.fn((brushId: string) =>
        emit({
          brushId,
          brushDimensionMode: getBrushNativeDimension(getBrushPreset(brushId)),
        }),
      ),
      setBrushDimensionMode: vi.fn((brushDimensionMode: BrushDimensionMode) =>
        emit({ brushDimensionMode }),
      ),
      setBrushSize: vi.fn(),
      setBrushOpacity: vi.fn(),
      setPressureEnabled: vi.fn(),
      setStabilization: vi.fn(),
    } as unknown as GuratEngine;

    const detach = useGuratStore.getState().attachEngine(mockEngine);
    useGuratStore.setState({ openPopover: 'brush' });

    try {
      const { rerender } = render(
        <>
          <BrushSidebar />
          <BrushLibraryPopover />
        </>,
      );

      // Default Technical Pen is 3D Volume
      const railToggle = screen.getByRole('button', {
        name: /Brush dimension: 3D Volume/i,
      });
      expect(railToggle.getAttribute('aria-pressed')).toBe('true');

      // Click rail toggle -> switches to 2D Flat
      fireEvent.click(railToggle);
      expect(mockEngine.setBrushDimensionMode).toHaveBeenCalledWith('2d');

      // In BrushLibraryPopover, click 3D Volume button -> switches back to 3D
      const volBtn = screen.getByRole('button', { name: '3D Volume stroke mode' });
      fireEvent.click(volBtn);
      expect(mockEngine.setBrushDimensionMode).toHaveBeenCalledWith('3d');

      // Select a harmony-web brush -> 3D Volume button is disabled and explains 2D-only limitation
      const webBrush = BRUSH_PRESETS.find((p) => p.builder === 'harmony-web')!;
      mockEngine.setBrush(webBrush.id);
      rerender(
        <>
          <BrushSidebar />
          <BrushLibraryPopover />
        </>,
      );

      const disabledVolBtn = screen.getByRole('button', { name: '3D Volume stroke mode' });
      expect((disabledVolBtn as HTMLButtonElement).disabled).toBe(true);
      expect(screen.getByText(/inherently 2D/i)).toBeTruthy();
    } finally {
      useGuratStore.setState({ openPopover: 'none' });
      detach();
    }
  });
});
