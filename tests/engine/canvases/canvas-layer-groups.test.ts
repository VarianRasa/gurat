import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { CanvasPlaneManager } from '../../../src/engine/canvases/CanvasPlaneManager';
import { StageManager } from '../../../src/engine/stage/StageManager';
import { createDefaultProject } from '../../../src/engine/core/types';
import {
  deserializeGuratProject,
  serializeGuratProject,
} from '../../../src/storage/GuratSerializer';

function makeFrontCamera(distance = 10): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
  camera.position.set(0, 0, distance);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  return camera;
}

describe('Canvas Plane Layer Groups', () => {
  let manager: CanvasPlaneManager;
  let stage: StageManager;

  beforeEach(() => {
    manager = new CanvasPlaneManager();
    stage = new StageManager();
  });

  afterEach(() => {
    manager.dispose();
  });

  it('creates groups, assigns layers, toggles visibility/opacity/collapsed, and computes effective render state', () => {
    const camera = makeFrontCamera();
    const canvas = manager.createViewAlignedCanvas(camera, new THREE.Vector3(0, 0, 0), 'Plan');
    const baseLayer = canvas.layers[0];
    const inkLayer = manager.addLayer(canvas.id, 'Ink');
    const shadeLayer = manager.addLayer(canvas.id, 'Shading');
    expect(inkLayer).not.toBeNull();
    expect(shadeLayer).not.toBeNull();

    const group = manager.createLayerGroup(canvas.id, 'Linework');
    expect(group).not.toBeNull();
    expect(group!.name).toBe('Linework');
    expect(group!.visible).toBe(true);
    expect(group!.collapsed).toBe(false);
    expect(group!.opacity).toBe(1);

    expect(manager.renameLayerGroup(canvas.id, group!.id, 'Clean Linework')).toBe(true);
    expect(manager.assignLayerToGroup(canvas.id, inkLayer!.id, group!.id)).toBe(true);
    expect(manager.assignLayerToGroup(canvas.id, shadeLayer!.id, group!.id)).toBe(true);
    // Reject assigning to a nonexistent group
    expect(manager.assignLayerToGroup(canvas.id, baseLayer.id, 'lgroup-missing')).toBe(false);

    // Toggle collapsed state
    expect(manager.setLayerGroupCollapsed(canvas.id, group!.id, true)).toBe(true);
    let updatedCanvas = manager.getCanvas(canvas.id)!;
    expect(updatedCanvas.layerGroups).toHaveLength(1);
    expect(updatedCanvas.layerGroups![0].name).toBe('Clean Linework');
    expect(updatedCanvas.layerGroups![0].collapsed).toBe(true);

    // Opacity multiplies group.opacity * layer.opacity
    manager.setLayerOpacity(canvas.id, shadeLayer!.id, 0.5);
    expect(manager.setLayerGroupOpacity(canvas.id, group!.id, 0.6)).toBe(true);
    expect(manager.getLayerEffectiveOpacity(canvas.id, shadeLayer!.id)).toBeCloseTo(0.3, 5);
    expect(manager.getLayerEffectiveOpacity(canvas.id, baseLayer.id)).toBeCloseTo(1, 5);

    const activeGroupId = stage.getActiveGroupId();
    const visibleState = manager.evaluateEffectiveRenderState({
      groupId: activeGroupId,
      canvasId: canvas.id,
      canvasLayerId: shadeLayer!.id,
      stage,
      contextFadeEnabled: false,
    });
    expect(visibleState.visible).toBe(true);
    expect(visibleState.editable).toBe(true);
    expect(visibleState.opacityMultiplier).toBeCloseTo(0.3, 5);

    // Hide group -> member layers become invisible & non-editable, ungrouped layer stays visible
    expect(manager.setLayerGroupVisible(canvas.id, group!.id, false)).toBe(true);
    expect(manager.isLayerVisible(canvas.id, inkLayer!.id)).toBe(false);
    expect(manager.isLayerVisible(canvas.id, shadeLayer!.id)).toBe(false);
    expect(manager.isLayerVisible(canvas.id, baseLayer.id)).toBe(true);

    const hiddenState = manager.evaluateEffectiveRenderState({
      groupId: activeGroupId,
      canvasId: canvas.id,
      canvasLayerId: shadeLayer!.id,
      stage,
      contextFadeEnabled: false,
    });
    expect(hiddenState.visible).toBe(false);
    expect(hiddenState.editable).toBe(false);

    // Re-show group, hide canvas -> canvas.visible gates visibility
    expect(manager.setLayerGroupVisible(canvas.id, group!.id, true)).toBe(true);
    expect(manager.isLayerVisible(canvas.id, inkLayer!.id)).toBe(true);
    manager.setCanvasVisible(canvas.id, false);
    expect(manager.isLayerVisible(canvas.id, inkLayer!.id)).toBe(false);
    manager.setCanvasVisible(canvas.id, true);

    // Unassign one layer explicitly
    expect(manager.assignLayerToGroup(canvas.id, inkLayer!.id, null)).toBe(true);
    updatedCanvas = manager.getCanvas(canvas.id)!;
    expect(updatedCanvas.layers.find((l) => l.id === inkLayer!.id)?.groupId).toBeNull();
    expect(updatedCanvas.layers.find((l) => l.id === shadeLayer!.id)?.groupId).toBe(group!.id);
  });

  it('deletes a layer group without losing member layers and cleanly unassigns them', () => {
    const camera = makeFrontCamera();
    const canvas = manager.createViewAlignedCanvas(camera, new THREE.Vector3(0, 0, 0), 'Walls');
    const l1 = canvas.layers[0];
    const l2 = manager.addLayer(canvas.id, 'Windows')!;

    const group = manager.createLayerGroup(canvas.id, 'Architecture')!;
    manager.assignLayerToGroup(canvas.id, l1.id, group.id);
    manager.assignLayerToGroup(canvas.id, l2.id, group.id);
    manager.setLayerGroupVisible(canvas.id, group.id, false);
    manager.setLayerGroupOpacity(canvas.id, group.id, 0.4);

    expect(manager.isLayerVisible(canvas.id, l1.id)).toBe(false);
    expect(manager.deleteLayerGroup(canvas.id, group.id)).toBe(true);
    expect(manager.deleteLayerGroup(canvas.id, group.id)).toBe(false);

    const after = manager.getCanvas(canvas.id)!;
    expect(after.layerGroups).toEqual([]);
    // Member layers are still intact and unassigned
    expect(after.layers).toHaveLength(2);
    expect(after.layers.map((l) => l.id)).toEqual([l1.id, l2.id]);
    expect(after.layers[0].groupId).toBeNull();
    expect(after.layers[1].groupId).toBeNull();
    // Visibility & opacity revert to layer-level values
    expect(manager.isLayerVisible(canvas.id, l1.id)).toBe(true);
    expect(manager.getLayerEffectiveOpacity(canvas.id, l1.id)).toBeCloseTo(1, 5);
  });

  it('preserves layerGroups and layer.groupId across .gurat v4 serialization round-trip and CanvasPlaneManager hydrate', () => {
    const camera = makeFrontCamera();
    const canvas = manager.createViewAlignedCanvas(camera, new THREE.Vector3(0, 0, 0), 'Elevation');
    const layerA = canvas.layers[0];
    const layerB = manager.addLayer(canvas.id, 'Color')!;

    const group = manager.createLayerGroup(canvas.id, 'Foreground')!;
    manager.setLayerGroupCollapsed(canvas.id, group.id, true);
    manager.setLayerGroupOpacity(canvas.id, group.id, 0.75);
    manager.setLayerGroupVisible(canvas.id, group.id, false);
    manager.assignLayerToGroup(canvas.id, layerB.id, group.id);

    const project = createDefaultProject('proj-layer-groups', 'Layer Groups Test');
    const serializedCanvases = manager.serialize();
    project.canvases = serializedCanvases.canvases;
    project.activeCanvasId = serializedCanvases.activeCanvasId;

    const json = serializeGuratProject(project);
    const parsedRaw = JSON.parse(json) as { schemaVersion: number };
    expect(parsedRaw.schemaVersion).toBe(4);

    const restored = deserializeGuratProject(json);
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;

    expect(restored.project.canvases).toHaveLength(1);
    const restoredCanvas = restored.project.canvases[0];
    expect(restoredCanvas.layerGroups).toEqual([
      {
        id: group.id,
        name: 'Foreground',
        visible: false,
        collapsed: true,
        opacity: 0.75,
      },
    ]);
    expect(restoredCanvas.layers.find((l) => l.id === layerA.id)?.groupId).toBeUndefined();
    expect(restoredCanvas.layers.find((l) => l.id === layerB.id)?.groupId).toBe(group.id);

    // Hydrate into a fresh CanvasPlaneManager and verify effective visibility/opacity & next ID allocation
    const manager2 = new CanvasPlaneManager();
    try {
      manager2.hydrate({
        canvases: restored.project.canvases,
        activeCanvasId: restored.project.activeCanvasId,
      });
      expect(manager2.isLayerVisible(canvas.id, layerB.id)).toBe(false);
      expect(manager2.getLayerEffectiveOpacity(canvas.id, layerB.id)).toBeCloseTo(0.75, 5);
      const nextGroup = manager2.createLayerGroup(canvas.id, 'Background')!;
      expect(nextGroup.id).not.toBe(group.id);
    } finally {
      manager2.dispose();
    }
  });
});
