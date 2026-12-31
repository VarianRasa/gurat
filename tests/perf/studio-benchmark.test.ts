import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  createDefaultMaterial,
  createDefaultProject,
  type StrokeData,
} from '../../src/engine/core/types';
import {
  deserializeGuratProject,
  serializeGuratProject,
} from '../../src/storage/GuratSerializer';
import { ProjectStore } from '../../src/storage/ProjectStore';

describe('R0.5: Studio Heavy-Project Benchmark (1,000 strokes, 10 layers, 2,048px reference)', () => {
  it('serializes, saves, loads, and deserializes a 1,000-stroke 10-layer project within practical studio budgets', async () => {
    const project = createDefaultProject('bench-heavy-1000', 'Heavy Studio Benchmark');
    project.canvases.push({
      id: 'canvas-bench',
      name: 'Main Sheet',
      visible: true,
      locked: false,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      width: 6,
      height: 4,
      clipToBounds: false,
      activeLayerId: 'layer-1',
      layers: Array.from({ length: 10 }, (_, i) => ({
        id: `layer-${i + 1}`,
        name: `Layer ${i + 1}`,
        visible: true,
        locked: false,
        opacity: 1,
        isReference: i === 0,
      })),
    });

    // Synthetic ~128 KB PNG payload representing a compressed 2048px architectural plan reference
    const largeRefDataUrl = `data:image/png;base64,${'A'.repeat(160_000)}`;
    project.guides.push({
      id: 'guide-2048',
      name: 'Floorplan 2048px',
      type: 'reference-image',
      visible: true,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      referenceImageDataUrl: largeRefDataUrl,
      referenceAspect: 1.5,
      referenceOpacity: 0.65,
    });

    // Generate 1,000 strokes across 10 layers (12 points each = 12,000 points)
    const mat = createDefaultMaterial();
    for (let i = 0; i < 1000; i++) {
      const layerIdx = (i % 10) + 1;
      const stroke: StrokeData = {
        id: `bench-s-${i}`,
        groupId: project.groups[0].id,
        guideId: null,
        canvasId: 'canvas-bench',
        canvasLayerId: `layer-${layerIdx}`,
        brushId: 'technical-pen',
        size: 0.032,
        material: mat,
        points: Array.from({ length: 12 }, (_, p) => ({
          position: [(i % 50) * 0.1 + p * 0.02, Math.floor(i / 50) * 0.15, 0],
          normal: [0, 0, 1],
          pressure: 0.75,
          tilt: [0, 0],
          t: p / 11,
        })),
      };
      project.strokes.push(stroke);
    }

    const t0 = performance.now();
    const serialized = serializeGuratProject(project);
    const tSerialize = performance.now() - t0;

    const t1 = performance.now();
    const parsed = deserializeGuratProject(serialized);
    const tDeserialize = performance.now() - t1;

    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.project.strokes).toHaveLength(1000);
      expect(parsed.project.canvases[0].layers).toHaveLength(10);
    }

    const store = new ProjectStore(`gurat-bench-${Date.now()}`);
    const t2 = performance.now();
    await store.saveProject(project, null);
    const tSave = performance.now() - t2;

    const t3 = performance.now();
    const loaded = await store.loadProject(project.id);
    const tLoad = performance.now() - t3;
    store.close();

    expect(loaded).not.toBeNull();
    expect(loaded!.strokes).toHaveLength(1000);
    // Sanity bounds (keep generous for CI/slow machines while verifying no O(n^2) blowups)
    expect(tSerialize).toBeLessThan(3000);
    expect(tDeserialize).toBeLessThan(3000);
    expect(tSave).toBeLessThan(5000);
    expect(tLoad).toBeLessThan(5000);
  });
});
