import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { CanvasPlaneManager } from '../../../src/engine/canvases/CanvasPlaneManager';
import { StageManager } from '../../../src/engine/stage/StageManager';
import type { CanvasPlaneData } from '../../../src/engine/core/types';

function makeFrontCamera(distance = 10): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
  camera.position.set(0, 0, distance);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  return camera;
}

describe('CanvasPlaneManager', () => {
  let manager: CanvasPlaneManager;
  let stage: StageManager;

  beforeEach(() => {
    manager = new CanvasPlaneManager();
    stage = new StageManager();
  });

  afterEach(() => {
    manager.dispose();
  });

  it('creates view-aligned, parallel (+/-1.0), perpendicular, and portal-frame canvases with accurate world<->local conversion', () => {
    const camera = makeFrontCamera(10);
    const target = new THREE.Vector3(1, 2, -3);

    const viewCanvas = manager.createViewAlignedCanvas(camera, target, 'Hero Plane', [6, 4]);
    expect(viewCanvas.name).toBe('Hero Plane');
    expect(viewCanvas.width).toBe(6);
    expect(viewCanvas.height).toBe(4);
    expect(viewCanvas.position).toEqual([1, 2, -3]);
    expect(viewCanvas.layers).toHaveLength(1);
    expect(viewCanvas.activeLayerId).toBe(viewCanvas.layers[0].id);
    expect(manager.getActiveCanvasId()).toBe(viewCanvas.id);

    // Parallel canvases shifted +/- 1.0 along source normal (+Z for front camera)
    const frontParallel = manager.createParallelCanvas(viewCanvas.id, 1.0, 'Front Layer');
    const backParallel = manager.createParallelCanvas(viewCanvas.id, -1.0, 'Back Layer');
    expect(frontParallel).not.toBeNull();
    expect(backParallel).not.toBeNull();
    expect(frontParallel!.position[0]).toBeCloseTo(1, 4);
    expect(frontParallel!.position[1]).toBeCloseTo(2, 4);
    expect(frontParallel!.position[2]).toBeCloseTo(-2, 4);
    expect(backParallel!.position[2]).toBeCloseTo(-4, 4);
    expect(frontParallel!.width).toBe(6);
    expect(frontParallel!.height).toBe(4);
    expect(manager.createParallelCanvas('missing-id', 1.0)).toBeNull();

    // Perpendicular wall planes (90 deg to ground and to each other)
    const wallX = manager.createPerpendicularCanvas(camera, new THREE.Vector3(0, 0, 0), 'x', 'Side Wall');
    const wallZ = manager.createPerpendicularCanvas(camera, new THREE.Vector3(0, 0, 0), 'z', 'Back Wall');
    const groupX = manager.getCanvasGroup(wallX.id)!;
    const groupZ = manager.getCanvasGroup(wallZ.id)!;
    groupX.updateMatrixWorld(true);
    groupZ.updateMatrixWorld(true);
    const quatX = new THREE.Quaternion();
    const quatZ = new THREE.Quaternion();
    groupX.getWorldQuaternion(quatX);
    groupZ.getWorldQuaternion(quatZ);
    const normalX = new THREE.Vector3(0, 0, 1).applyQuaternion(quatX).normalize();
    const normalZ = new THREE.Vector3(0, 0, 1).applyQuaternion(quatZ).normalize();
    expect(Math.abs(normalX.y)).toBeCloseTo(0, 4);
    expect(Math.abs(normalZ.y)).toBeCloseTo(0, 4);
    expect(Math.abs(normalX.dot(normalZ))).toBeCloseTo(0, 4);

    // Portal frame spawns 1.5 units in front of target (toward camera) at default 3.2 x 3.2
    const portal = manager.createPortalFrameCanvas(camera, target);
    expect(portal.isPortalFrame).toBe(true);
    expect(portal.width).toBeCloseTo(3.2, 4);
    expect(portal.height).toBeCloseTo(3.2, 4);
    expect(portal.position[0]).toBeCloseTo(1, 4);
    expect(portal.position[1]).toBeCloseTo(2, 4);
    expect(portal.position[2]).toBeCloseTo(-1.5, 4);

    // worldToCanvasLocal <-> canvasLocalToWorld round-trip under transform & non-uniform scale
    manager.transformCanvas(viewCanvas.id, [2, -1, 3], [0, Math.PI / 2, 0], [2, 1, 1]);
    const localInput: [number, number, number] = [1.5, 0.5, 0];
    const worldOut = manager.canvasLocalToWorld(viewCanvas.id, localInput);
    expect(worldOut).not.toBeNull();
    // Rotated +90 deg around Y: local +X (1.5 * 2 = 3) maps to world -Z
    expect(worldOut![0]).toBeCloseTo(2, 4);
    expect(worldOut![1]).toBeCloseTo(-0.5, 4);
    expect(worldOut![2]).toBeCloseTo(0, 4);

    const localRoundTrip = manager.worldToCanvasLocal(viewCanvas.id, worldOut!);
    expect(localRoundTrip).not.toBeNull();
    expect(localRoundTrip![0]).toBeCloseTo(localInput[0], 4);
    expect(localRoundTrip![1]).toBeCloseTo(localInput[1], 4);
    expect(localRoundTrip![2]).toBeCloseTo(localInput[2], 4);

    // Missing canvas, NaN coordinates, and singular zero scale return null safely
    expect(manager.worldToCanvasLocal('missing', [0, 0, 0])).toBeNull();
    expect(manager.canvasLocalToWorld('missing', [0, 0, 0])).toBeNull();
    expect(manager.worldToCanvasLocal(viewCanvas.id, [Number.NaN, 0, 0])).toBeNull();
    manager.transformCanvas(viewCanvas.id, [0, 0, 0], [0, 0, 0], [1, 0, 1]);
    expect(manager.worldToCanvasLocal(viewCanvas.id, [1, 1, 1])).toBeNull();
  });

  it('marks visual overlay meshes with isCanvasOverlay=true while keeping artwork children visible', () => {
    const camera = makeFrontCamera();
    const canvas = manager.createViewAlignedCanvas(camera, new THREE.Vector3(0, 0, 0));
    const group = manager.getCanvasGroup(canvas.id)!;

    const artwork = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.2, 0.2),
      new THREE.MeshBasicMaterial(),
    );
    group.add(artwork);

    const overlays = manager.getOverlayObjects();
    expect(overlays.length).toBeGreaterThan(0);
    for (const overlay of overlays) {
      expect(overlay.userData.isCanvasOverlay).toBe(true);
      overlay.traverse((child) => {
        expect(child.userData.isCanvasOverlay).toBe(true);
      });
      overlay.visible = false;
    }

    expect(artwork.visible).toBe(true);
    expect(artwork.userData.isCanvasOverlay).toBeUndefined();
    artwork.geometry.dispose();
    (artwork.material as THREE.Material).dispose();
  });

  it('positions all canvas overlay meshes strictly behind Layer 0 fills to avoid overlap and z-fighting', () => {
    const camera = makeFrontCamera();
    const canvas = manager.createViewAlignedCanvas(camera, new THREE.Vector3(0, 0, 0));
    const layer0FillZ = manager.getLayerZOffset(canvas.id, canvas.layers[0].id, true);

    const overlayMeshes: Array<THREE.Mesh | THREE.LineSegments> = [];
    for (const overlay of manager.getOverlayObjects()) {
      overlay.traverse((child) => {
        if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
          overlayMeshes.push(child);
        }
      });
    }

    expect(overlayMeshes.map((mesh) => mesh.name).sort()).toEqual([
      `${canvas.id}-body`,
      `${canvas.id}-frame`,
      `${canvas.id}-grid`,
    ]);
    for (const mesh of overlayMeshes) {
      expect(mesh.position.z).toBeLessThan(layer0FillZ);
    }

    const body = overlayMeshes.find((mesh) => mesh.name === `${canvas.id}-body`)!;
    const grid = overlayMeshes.find((mesh) => mesh.name === `${canvas.id}-grid`)!;
    const frame = overlayMeshes.find((mesh) => mesh.name === `${canvas.id}-frame`)!;
    expect(body.position.z).toBeLessThan(grid.position.z);
    expect(grid.position.z).toBeLessThan(frame.position.z);
    expect(frame.position.z).toBeLessThan(layer0FillZ);
  });

  it('manages nested layer CRUD, prevents deleting the last layer, and computes deterministic z-offsets', () => {
    const camera = makeFrontCamera();
    const canvas = manager.createViewAlignedCanvas(camera, new THREE.Vector3(0, 0, 0));
    const l1 = canvas.layers[0];

    // Cannot delete the sole remaining layer
    expect(manager.deleteLayer(canvas.id, l1.id)).toBe(false);
    expect(manager.addLayer('missing', 'Nope')).toBeNull();

    const l2 = manager.addLayer(canvas.id, '  Linework  ')!;
    const l3 = manager.addLayer(canvas.id, 'Highlights')!;
    expect(l2.name).toBe('Linework');
    expect(manager.getCanvas(canvas.id)!.activeLayerId).toBe(l3.id);

    // Deterministic micro-depth stacking: index * 0.002 - (isFill ? 0.0006 : 0)
    expect(manager.getLayerZOffset(canvas.id, l1.id, false)).toBeCloseTo(0, 6);
    expect(manager.getLayerZOffset(canvas.id, l1.id, true)).toBeCloseTo(-0.0006, 6);
    expect(manager.getLayerZOffset(canvas.id, l2.id, false)).toBeCloseTo(0.002, 6);
    expect(manager.getLayerZOffset(canvas.id, l2.id, true)).toBeCloseTo(0.0014, 6);
    expect(manager.getLayerZOffset(canvas.id, l3.id, false)).toBeCloseTo(0.004, 6);
    expect(manager.getLayerZOffset(canvas.id, l3.id, true)).toBeCloseTo(0.0034, 6);
    expect(manager.getLayerZOffset(canvas.id, l2.id, true)).toBeLessThan(
      manager.getLayerZOffset(canvas.id, l2.id, false),
    );
    expect(manager.getLayerZOffset(canvas.id, l2.id, true)).toBeGreaterThan(
      manager.getLayerZOffset(canvas.id, l1.id, false),
    );

    // Reorder updates stacking offsets and clamps out-of-bounds indices
    manager.reorderLayer(canvas.id, l3.id, 0);
    expect(manager.getCanvas(canvas.id)!.layers.map((l) => l.id)).toEqual([l3.id, l1.id, l2.id]);
    expect(manager.getLayerZOffset(canvas.id, l3.id, false)).toBeCloseTo(0, 6);
    expect(manager.getLayerZOffset(canvas.id, l2.id, false)).toBeCloseTo(0.004, 6);

    manager.reorderLayer(canvas.id, l3.id, 99);
    expect(manager.getCanvas(canvas.id)!.layers.map((l) => l.id)).toEqual([l1.id, l2.id, l3.id]);
    manager.reorderLayer(canvas.id, l1.id, Number.NaN);
    expect(manager.getCanvas(canvas.id)!.layers.map((l) => l.id)).toEqual([l1.id, l2.id, l3.id]);

    // Rename, opacity clamping, visibility, lock, active switching
    manager.renameLayer(canvas.id, l2.id, '  Ink  ');
    manager.renameLayer(canvas.id, l2.id, '   ');
    manager.setLayerOpacity(canvas.id, l2.id, 1.8);
    expect(manager.getCanvas(canvas.id)!.layers[1].name).toBe('Ink');
    expect(manager.getCanvas(canvas.id)!.layers[1].opacity).toBe(1);
    manager.setLayerOpacity(canvas.id, l2.id, -0.4);
    expect(manager.getCanvas(canvas.id)!.layers[1].opacity).toBe(0);
    manager.setLayerOpacity(canvas.id, l2.id, Number.NaN);
    expect(manager.getCanvas(canvas.id)!.layers[1].opacity).toBe(0);

    manager.setActiveLayer(canvas.id, l3.id);
    expect(manager.deleteLayer(canvas.id, l3.id)).toBe(true);
    expect(manager.getCanvas(canvas.id)!.activeLayerId).toBe(l2.id);
    expect(manager.deleteLayer(canvas.id, 'missing')).toBe(false);
  });

  it('clamps out-of-bounds ray hits strictly to [-w/2, w/2] x [-h/2, h/2] when clipToBounds is true (Review Focus #1)', () => {
    const camera = makeFrontCamera();
    const canvas = manager.createViewAlignedCanvas(camera, new THREE.Vector3(0, 0, 0), 'Framed', [4, 2]);
    const layerId = canvas.activeLayerId;

    // Unclamped by default: ray at (5, -3) passes straight through local (5, -3, 0)
    const outsideRay = new THREE.Ray(new THREE.Vector3(5, -3, 6), new THREE.Vector3(0, 0, -1));
    const unclampedHit = manager.raycastActiveCanvas(outsideRay);
    expect(unclampedHit).not.toBeNull();
    expect(unclampedHit!.clamped).toBe(false);
    expect(unclampedHit!.localPos[0]).toBeCloseTo(5, 4);
    expect(unclampedHit!.localPos[1]).toBeCloseTo(-3, 4);
    expect(unclampedHit!.localPos[2]).toBeCloseTo(0, 4);

    // Enable clipToBounds: out-of-bounds hit clamps to (2, -1, 0) with clamped: true
    manager.setCanvasClipToBounds(canvas.id, true);
    const clampedHit = manager.raycastActiveCanvas(outsideRay);
    expect(clampedHit).not.toBeNull();
    expect(clampedHit!.clamped).toBe(true);
    expect(clampedHit!.canvasId).toBe(canvas.id);
    expect(clampedHit!.layerId).toBe(layerId);
    expect(clampedHit!.localPos[0]).toBeCloseTo(2, 4);
    expect(clampedHit!.localPos[1]).toBeCloseTo(-1, 4);
    expect(clampedHit!.localPos[2]).toBeCloseTo(0, 4);
    expect(clampedHit!.worldPos[0]).toBeCloseTo(2, 4);
    expect(clampedHit!.worldPos[1]).toBeCloseTo(-1, 4);
    expect(clampedHit!.worldNormal[2]).toBeCloseTo(1, 4);

    // In-bounds hit stays unclamped
    const insideRay = new THREE.Ray(new THREE.Vector3(-1, 0.5, 6), new THREE.Vector3(0, 0, -1));
    const insideHit = manager.raycastActiveCanvas(insideRay);
    expect(insideHit).not.toBeNull();
    expect(insideHit!.clamped).toBe(false);
    expect(insideHit!.localPos[0]).toBeCloseTo(-1, 4);
    expect(insideHit!.localPos[1]).toBeCloseTo(0.5, 4);

    // Back-face hit flips worldNormal toward the incoming ray
    const backRay = new THREE.Ray(new THREE.Vector3(0, 0, -6), new THREE.Vector3(0, 0, 1));
    const backHit = manager.raycastActiveCanvas(backRay);
    expect(backHit).not.toBeNull();
    expect(backHit!.worldNormal[2]).toBeCloseTo(-1, 4);

    // Hidden canvas returns null
    manager.setCanvasVisible(canvas.id, false);
    expect(manager.raycastActiveCanvas(insideRay)).toBeNull();
    manager.setCanvasVisible(canvas.id, true);

    // Parallel ray or null active canvas returns null
    expect(
      manager.raycastActiveCanvas(new THREE.Ray(new THREE.Vector3(0, 0, 5), new THREE.Vector3(1, 0, 0))),
    ).toBeNull();
    manager.setActiveCanvas(null);
    expect(manager.raycastActiveCanvas(insideRay)).toBeNull();
  });

  it('picks closest visible canvas plane at ray and ignores hidden planes or misses', () => {
    const camera = makeFrontCamera();
    const back = manager.createViewAlignedCanvas(camera, new THREE.Vector3(0, 0, -2), 'Back', [4, 4]);
    const front = manager.createParallelCanvas(back.id, 2, 'Front')!; // z = 0

    const centerRay = new THREE.Ray(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
    expect(manager.pickCanvasAtRay(centerRay)).toBe(front.id);

    manager.setCanvasVisible(front.id, false);
    expect(manager.pickCanvasAtRay(centerRay)).toBe(back.id);

    const missRay = new THREE.Ray(new THREE.Vector3(10, 10, 5), new THREE.Vector3(0, 0, -1));
    expect(manager.pickCanvasAtRay(missRay)).toBeNull();
  });

  it('passes through a foreground Portal Frame cutout hole via filterHit to pick a deeper canvas', () => {
    const camera = makeFrontCamera();
    const back = manager.createViewAlignedCanvas(camera, new THREE.Vector3(0, 0, -3), 'Back', [4, 4]);
    const portal = manager.createPortalFrameCanvas(camera, new THREE.Vector3(0, 0, -1.5), 1.5); // z = 0

    const rejectHole = (canvasId: string, localPoint2D: [number, number]) => {
      if (canvasId !== portal.id) return true;
      return Math.abs(localPoint2D[0]) > 1 || Math.abs(localPoint2D[1]) > 1;
    };

    const throughWindowRay = new THREE.Ray(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
    expect(manager.pickCanvasAtRay(throughWindowRay, rejectHole)).toBe(back.id);

    const onFrameBorderRay = new THREE.Ray(new THREE.Vector3(1.4, 0, 5), new THREE.Vector3(0, 0, -1));
    expect(manager.pickCanvasAtRay(onFrameBorderRay, rejectHole)).toBe(portal.id);
  });

  it('applies non-destructive Ref ghost override and restores exact prior opacity & locked state (Review Focus #1)', () => {
    const camera = makeFrontCamera();
    const g1 = stage.getGroups()[0];
    const canvas = manager.createViewAlignedCanvas(camera, new THREE.Vector3(0, 0, 0));
    const l1 = canvas.activeLayerId;

    // Set non-default underlying opacity & unlocked state on both group and layer
    stage.setGroupOpacity(g1.id, 0.8);
    stage.setGroupLocked(g1.id, false);
    manager.setLayerOpacity(canvas.id, l1, 0.75);
    manager.setLayerLocked(canvas.id, l1, false);

    // Toggle Layer Ref ON
    manager.toggleLayerReference(canvas.id, l1);
    const refLayerState = manager.evaluateEffectiveRenderState({
      groupId: g1.id,
      canvasId: canvas.id,
      canvasLayerId: l1,
      stage,
      contextFadeEnabled: false,
    });
    expect(refLayerState.visible).toBe(true);
    expect(refLayerState.editable).toBe(false);
    expect(refLayerState.refTinted).toBe(true);
    expect(refLayerState.opacityMultiplier).toBeLessThanOrEqual(0.25);
    expect(refLayerState.opacityMultiplier).toBeCloseTo(0.25, 4);
    // Underlying fields must remain unchanged
    expect(manager.getCanvas(canvas.id)!.layers[0].opacity).toBeCloseTo(0.75, 4);
    expect(manager.getCanvas(canvas.id)!.layers[0].locked).toBe(false);

    // Toggle Layer Ref OFF restores exact prior opacity (0.8 * 0.75 = 0.6) and unlocked state
    manager.toggleLayerReference(canvas.id, l1);
    const restoredLayerState = manager.evaluateEffectiveRenderState({
      groupId: g1.id,
      canvasId: canvas.id,
      canvasLayerId: l1,
      stage,
      contextFadeEnabled: false,
    });
    expect(restoredLayerState).toEqual({
      visible: true,
      editable: true,
      opacityMultiplier: expect.closeTo(0.6, 4),
      refTinted: false,
    });

    // Toggle Group Ref ON (also verify locked=true is preserved)
    stage.setGroupLocked(g1.id, true);
    stage.toggleGroupReference(g1.id);
    expect(stage.isGroupEditable(g1.id)).toBe(false);
    expect(stage.getGroup(g1.id)!.isReference).toBe(true);
    expect(stage.getGroup(g1.id)!.opacity).toBeCloseTo(0.8, 4);
    expect(stage.getGroup(g1.id)!.locked).toBe(true);

    const refGroupState = manager.evaluateEffectiveRenderState({
      groupId: g1.id,
      canvasId: canvas.id,
      canvasLayerId: l1,
      stage,
      contextFadeEnabled: false,
    });
    expect(refGroupState.editable).toBe(false);
    expect(refGroupState.refTinted).toBe(true);
    expect(refGroupState.opacityMultiplier).toBeLessThanOrEqual(0.25);

    // Toggle Group Ref OFF restores prior locked=true and opacity=0.8
    stage.toggleGroupReference(g1.id);
    expect(stage.getGroup(g1.id)!.isReference).toBe(false);
    expect(stage.getGroup(g1.id)!.locked).toBe(true);
    expect(stage.isGroupEditable(g1.id)).toBe(false);
    const afterGroupRef = manager.evaluateEffectiveRenderState({
      groupId: g1.id,
      canvasId: canvas.id,
      canvasLayerId: l1,
      stage,
      contextFadeEnabled: false,
    });
    expect(afterGroupRef.refTinted).toBe(false);
    expect(afterGroupRef.opacityMultiplier).toBeCloseTo(0.6, 4);

    // Ref override never brightens already-dimmer artwork (< 0.25)
    stage.setGroupOpacity(g1.id, 0.1);
    stage.toggleGroupReference(g1.id);
    const dimRefState = manager.evaluateEffectiveRenderState({
      groupId: g1.id,
      canvasId: null,
      canvasLayerId: null,
      stage,
      contextFadeEnabled: false,
    });
    expect(dimRefState.opacityMultiplier).toBeCloseTo(0.1, 4);
    expect(dimRefState.refTinted).toBe(true);
    expect(dimRefState.editable).toBe(false);
  });

  it('enforces orthogonal Group x Canvas rules, Context Fade dimming (0.22), and forExport exclusion (Review Focus #1)', () => {
    const camera = makeFrontCamera();
    const g1 = stage.getGroups()[0];
    const g2 = stage.createGroup('Background');
    stage.setActiveGroup(g1.id);
    stage.setGroupOpacity(g1.id, 0.8);
    stage.setGroupOpacity(g2.id, 0.5);

    const c1 = manager.createViewAlignedCanvas(camera, new THREE.Vector3(0, 0, 0), 'C1');
    const c2 = manager.createParallelCanvas(c1.id, -1, 'C2')!;
    manager.setLayerOpacity(c1.id, c1.activeLayerId, 0.5);
    manager.setLayerOpacity(c2.id, c2.activeLayerId, 1.0);
    manager.setActiveCanvas(c1.id);

    // Visibility intersection
    manager.setCanvasVisible(c2.id, false);
    expect(
      manager.evaluateEffectiveRenderState({
        groupId: g1.id,
        canvasId: c2.id,
        canvasLayerId: c2.activeLayerId,
        stage,
        contextFadeEnabled: false,
      }).visible,
    ).toBe(false);
    manager.setCanvasVisible(c2.id, true);

    manager.setLayerVisible(c1.id, c1.activeLayerId, false);
    expect(
      manager.evaluateEffectiveRenderState({
        groupId: g1.id,
        canvasId: c1.id,
        canvasLayerId: c1.activeLayerId,
        stage,
        contextFadeEnabled: false,
      }).visible,
    ).toBe(false);
    manager.setLayerVisible(c1.id, c1.activeLayerId, true);

    // Lock intersection
    manager.setCanvasLocked(c1.id, true);
    expect(
      manager.evaluateEffectiveRenderState({
        groupId: g1.id,
        canvasId: c1.id,
        canvasLayerId: c1.activeLayerId,
        stage,
        contextFadeEnabled: false,
      }).editable,
    ).toBe(false);
    manager.setCanvasLocked(c1.id, false);

    // With activeCanvasId !== null, Context Fade dims non-active canvas to 0.22
    const activeCanvasState = manager.evaluateEffectiveRenderState({
      groupId: g1.id,
      canvasId: c1.id,
      canvasLayerId: c1.activeLayerId,
      stage,
      contextFadeEnabled: true,
    });
    const inactiveCanvasState = manager.evaluateEffectiveRenderState({
      groupId: g1.id,
      canvasId: c2.id,
      canvasLayerId: c2.activeLayerId,
      stage,
      contextFadeEnabled: true,
    });
    expect(activeCanvasState.opacityMultiplier).toBeCloseTo(0.8 * 0.5, 4);
    expect(inactiveCanvasState.opacityMultiplier).toBeCloseTo(0.8 * 1.0 * 0.22, 4);

    // forExport: true ALWAYS excludes temporary Context Fade
    const exportedInactiveState = manager.evaluateEffectiveRenderState({
      groupId: g1.id,
      canvasId: c2.id,
      canvasLayerId: c2.activeLayerId,
      stage,
      contextFadeEnabled: true,
      forExport: true,
    });
    expect(exportedInactiveState.opacityMultiplier).toBeCloseTo(0.8 * 1.0, 4);

    // With activeCanvasId === null, Context Fade dims non-active group to 0.22
    manager.setActiveCanvas(null);
    const activeGroupState = manager.evaluateEffectiveRenderState({
      groupId: g1.id,
      canvasId: null,
      canvasLayerId: null,
      stage,
      contextFadeEnabled: true,
    });
    const inactiveGroupState = manager.evaluateEffectiveRenderState({
      groupId: g2.id,
      canvasId: null,
      canvasLayerId: null,
      stage,
      contextFadeEnabled: true,
    });
    expect(activeGroupState.opacityMultiplier).toBeCloseTo(0.8, 4);
    expect(inactiveGroupState.opacityMultiplier).toBeCloseTo(0.5 * 0.22, 4);

    const exportedInactiveGroup = manager.evaluateEffectiveRenderState({
      groupId: g2.id,
      canvasId: null,
      canvasLayerId: null,
      stage,
      contextFadeEnabled: true,
      forExport: true,
    });
    expect(exportedInactiveGroup.opacityMultiplier).toBeCloseTo(0.5, 4);
  });

  it('defensively clones data, round-trips serialize/hydrate without ID collisions, and disposes GPU resources', () => {
    const camera = makeFrontCamera();
    const c1 = manager.createViewAlignedCanvas(camera, new THREE.Vector3(0, 0, 0), 'Sketch');
    manager.addLayer(c1.id, 'Color');
    manager.setCanvasClipToBounds(c1.id, true);

    // Mutating returned object does not mutate manager state
    c1.name = 'MUTATED';
    c1.position[0] = 999;
    c1.layers[0].name = 'MUTATED_LAYER';
    expect(manager.getCanvas(c1.id)!.name).toBe('Sketch');
    expect(manager.getCanvas(c1.id)!.position[0]).toBe(0);
    expect(manager.getCanvas(c1.id)!.layers[0].name).toBe('Layer 1');

    const snapshot = manager.serialize();
    // Add high-numbered canvas and layer to verify collision-free ID allocation on hydrate
    const extra: CanvasPlaneData = {
      id: 'canvas-42',
      name: 'High Seq',
      visible: true,
      locked: false,
      position: [1, 2, 3],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      width: 5,
      height: 3,
      clipToBounds: false,
      layers: [
        {
          id: 'layer-99',
          name: 'Top',
          visible: true,
          locked: false,
          opacity: 0.7,
          isReference: true,
        },
      ],
      activeLayerId: 'layer-99',
    };
    snapshot.canvases.push(extra);

    const restored = new CanvasPlaneManager();
    restored.hydrate(snapshot);
    expect(restored.getCanvases()).toHaveLength(2);
    expect(restored.getActiveCanvasId()).toBe(c1.id);
    expect(restored.getCanvas('canvas-42')!.layers[0].isReference).toBe(true);

    // Mutating snapshot after hydrate does not mutate restored instance
    snapshot.canvases[0].name = 'CORRUPT';
    expect(restored.getCanvas(c1.id)!.name).toBe('Sketch');

    // Newly created canvas & layer IDs do not collide with hydrated IDs
    const nextCanvas = restored.createViewAlignedCanvas(camera, new THREE.Vector3(0, 0, 0));
    expect(nextCanvas.id).not.toBe('canvas-42');
    expect(nextCanvas.id).not.toBe(c1.id);
    const nextLayer = restored.addLayer(nextCanvas.id, 'Extra')!;
    expect(nextLayer.id).not.toBe('layer-99');

    // Hydrating with dangling activeCanvasId falls back to null; empty layers falls back to 1 default layer
    restored.hydrate({
      canvases: [{ ...extra, layers: [], activeLayerId: 'missing' }],
      activeCanvasId: 'missing-canvas',
    });
    expect(restored.getActiveCanvasId()).toBeNull();
    expect(restored.getCanvas('canvas-42')!.layers).toHaveLength(1);
    expect(restored.getCanvas('canvas-42')!.activeLayerId).toBe(
      restored.getCanvas('canvas-42')!.layers[0].id,
    );

    // Dispose frees all overlay geometries & materials and removes groups from root
    const disposeSpies: Array<ReturnType<typeof vi.spyOn>> = [];
    for (const overlay of restored.getOverlayObjects()) {
      overlay.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          disposeSpies.push(vi.spyOn(obj.geometry, 'dispose'));
          disposeSpies.push(vi.spyOn(obj.material as THREE.Material, 'dispose'));
        }
      });
    }
    expect(disposeSpies.length).toBeGreaterThanOrEqual(4);
    restored.dispose();
    for (const spy of disposeSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }
    expect(restored.root.children).toHaveLength(0);
    expect(restored.getCanvases()).toHaveLength(0);
    expect(restored.getActiveCanvasId()).toBeNull();
  });

  it('supports StageManager.setGroupOpacity clamping and non-destructive toggleGroupReference', () => {
    const g1 = stage.getGroups()[0];
    stage.setGroupOpacity(g1.id, 1.5);
    expect(stage.getGroup(g1.id)!.opacity).toBe(1);
    stage.setGroupOpacity(g1.id, -0.5);
    expect(stage.getGroup(g1.id)!.opacity).toBe(0);
    stage.setGroupOpacity(g1.id, 0.42);
    stage.setGroupOpacity(g1.id, Number.NaN);
    expect(stage.getGroup(g1.id)!.opacity).toBeCloseTo(0.42, 4);
    stage.setGroupOpacity('missing', 0.2);

    stage.setGroupLocked(g1.id, false);
    expect(stage.isGroupEditable(g1.id)).toBe(true);
    stage.toggleGroupReference(g1.id);
    expect(stage.getGroup(g1.id)!.isReference).toBe(true);
    expect(stage.isGroupEditable(g1.id)).toBe(false);
    expect(stage.getGroup(g1.id)!.opacity).toBeCloseTo(0.42, 4);
    expect(stage.getGroup(g1.id)!.locked).toBe(false);
    stage.toggleGroupReference(g1.id);
    expect(stage.getGroup(g1.id)!.isReference).toBe(false);
    expect(stage.isGroupEditable(g1.id)).toBe(true);
    stage.toggleGroupReference('missing');
  });
});
