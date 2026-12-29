import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { CanvasPlaneManager } from '../../../src/engine/canvases/CanvasPlaneManager';
import { BookmarkSequencer } from '../../../src/engine/camera/BookmarkSequencer';
import {
  createDefaultProject,
  type CameraState,
  type EnvironmentConfig,
} from '../../../src/engine/core/types';

function makeFrontCamera(distance = 10): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
  camera.position.set(0, 0, distance);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  return camera;
}

function makeCamera(overrides: Partial<CameraState> = {}): CameraState {
  return {
    target: [0, 0, 0],
    azimuth: 0,
    polar: Math.PI / 3,
    distance: 10,
    fov: 37.8493,
    ...overrides,
  };
}

function makeEnv(overrides: Partial<EnvironmentConfig> = {}): EnvironmentConfig {
  return {
    ...createDefaultProject('hinge-seq-test').environment,
    ...overrides,
  };
}

function findHingeLine(overlay: THREE.Object3D, canvasId: string): THREE.Line | undefined {
  let found: THREE.Line | undefined;
  overlay.traverse((child) => {
    if (child instanceof THREE.Line && child.name === `${canvasId}-hinge-line`) {
      found = child;
    }
  });
  return found;
}

describe('CanvasPlaneManager — Hinged Pivots', () => {
  let manager: CanvasPlaneManager;

  beforeEach(() => {
    manager = new CanvasPlaneManager();
  });

  afterEach(() => {
    manager.dispose();
  });

  it('rotates top edge forward into +Z while keeping bottom hinge edge stationary at PI/2', () => {
    const camera = makeFrontCamera();
    const width = 4;
    const height = 2;
    const canvas = manager.createViewAlignedCanvas(
      camera,
      new THREE.Vector3(0, 0, 0),
      'Box Lid',
      [width, height],
    );

    expect(manager.setCanvasHingePreset(canvas.id, 'bottom')).toBe(true);
    const afterPreset = manager.getCanvas(canvas.id)!;
    expect(afterPreset.hinge).toEqual({
      enabled: true,
      pivot: [0, -height / 2, 0],
      axis: [1, 0, 0],
      angle: 0,
    });

    expect(manager.setCanvasHingeAngle(canvas.id, Math.PI / 2)).toBe(true);
    expect(manager.getCanvas(canvas.id)!.hinge!.angle).toBeCloseTo(Math.PI / 2, 6);

    const bottomWorld = manager.canvasLocalToWorld(canvas.id, [0, -height / 2, 0])!;
    expect(bottomWorld[0]).toBeCloseTo(0, 5);
    expect(bottomWorld[1]).toBeCloseTo(-height / 2, 5);
    expect(bottomWorld[2]).toBeCloseTo(0, 5);

    const topWorld = manager.canvasLocalToWorld(canvas.id, [0, height / 2, 0])!;
    expect(topWorld[0]).toBeCloseTo(0, 5);
    expect(topWorld[1]).toBeCloseTo(-height / 2, 5);
    expect(topWorld[2]).toBeCloseTo(height, 5);

    // Confirm left/right corners along bottom hinge stay stationary too
    const bottomLeft = manager.canvasLocalToWorld(canvas.id, [-width / 2, -height / 2, 0])!;
    const bottomRight = manager.canvasLocalToWorld(canvas.id, [width / 2, -height / 2, 0])!;
    expect(bottomLeft).toEqual([
      expect.closeTo(-width / 2, 5),
      expect.closeTo(-height / 2, 5),
      expect.closeTo(0, 5),
    ]);
    expect(bottomRight).toEqual([
      expect.closeTo(width / 2, 5),
      expect.closeTo(-height / 2, 5),
      expect.closeTo(0, 5),
    ]);
  });

  it('supports top, left, right presets, angle clamping, invalid guards, and none reset', () => {
    const camera = makeFrontCamera();
    const width = 4;
    const height = 2;
    const canvas = manager.createViewAlignedCanvas(
      camera,
      new THREE.Vector3(0, 0, 0),
      'Fold',
      [width, height],
    );

    expect(manager.setCanvasHingePreset('missing', 'bottom')).toBe(false);
    expect(manager.setCanvasHingeAngle('missing', 0.5)).toBe(false);
    expect(manager.setCanvasHingeAngle(canvas.id, 0.5)).toBe(false);

    // Top preset keeps top edge stationary
    expect(manager.setCanvasHingePreset(canvas.id, 'top')).toBe(true);
    expect(manager.getCanvas(canvas.id)!.hinge!.pivot).toEqual([0, height / 2, 0]);
    expect(manager.getCanvas(canvas.id)!.hinge!.axis).toEqual([1, 0, 0]);
    expect(manager.setCanvasHingeAngle(canvas.id, Math.PI / 2)).toBe(true);
    const topPinned = manager.canvasLocalToWorld(canvas.id, [0, height / 2, 0])!;
    expect(topPinned[1]).toBeCloseTo(height / 2, 5);
    expect(topPinned[2]).toBeCloseTo(0, 5);
    const bottomSwung = manager.canvasLocalToWorld(canvas.id, [0, -height / 2, 0])!;
    expect(bottomSwung[1]).toBeCloseTo(height / 2, 5);
    expect(bottomSwung[2]).toBeCloseTo(-height, 5);

    // Left preset keeps left edge stationary, swings right edge into -Z at +PI/2 around +Y
    expect(manager.setCanvasHingePreset(canvas.id, 'left')).toBe(true);
    expect(manager.getCanvas(canvas.id)!.hinge!.pivot).toEqual([-width / 2, 0, 0]);
    expect(manager.getCanvas(canvas.id)!.hinge!.axis).toEqual([0, 1, 0]);
    const leftPinned = manager.canvasLocalToWorld(canvas.id, [-width / 2, 0, 0])!;
    expect(leftPinned[0]).toBeCloseTo(-width / 2, 5);
    expect(leftPinned[2]).toBeCloseTo(0, 5);
    const rightSwung = manager.canvasLocalToWorld(canvas.id, [width / 2, 0, 0])!;
    expect(rightSwung[0]).toBeCloseTo(-width / 2, 5);
    expect(rightSwung[2]).toBeCloseTo(-width, 5);

    // Right preset keeps right edge stationary, swings left edge into +Z at +PI/2 around +Y
    expect(manager.setCanvasHingePreset(canvas.id, 'right')).toBe(true);
    expect(manager.getCanvas(canvas.id)!.hinge!.pivot).toEqual([width / 2, 0, 0]);
    expect(manager.getCanvas(canvas.id)!.hinge!.axis).toEqual([0, 1, 0]);
    const rightPinned = manager.canvasLocalToWorld(canvas.id, [width / 2, 0, 0])!;
    expect(rightPinned[0]).toBeCloseTo(width / 2, 5);
    expect(rightPinned[2]).toBeCloseTo(0, 5);
    const leftSwung = manager.canvasLocalToWorld(canvas.id, [-width / 2, 0, 0])!;
    expect(leftSwung[0]).toBeCloseTo(width / 2, 5);
    expect(leftSwung[2]).toBeCloseTo(width, 5);

    // Clamp angle to [-PI, PI] and reject non-finite inputs
    expect(manager.setCanvasHingeAngle(canvas.id, 99)).toBe(true);
    expect(manager.getCanvas(canvas.id)!.hinge!.angle).toBeCloseTo(Math.PI, 6);
    expect(manager.setCanvasHingeAngle(canvas.id, -99)).toBe(true);
    expect(manager.getCanvas(canvas.id)!.hinge!.angle).toBeCloseTo(-Math.PI, 6);
    expect(manager.setCanvasHingeAngle(canvas.id, Number.NaN)).toBe(false);
    expect(manager.setCanvasHingeAngle(canvas.id, Number.POSITIVE_INFINITY)).toBe(false);
    expect(manager.getCanvas(canvas.id)!.hinge!.angle).toBeCloseTo(-Math.PI, 6);

    // Reset with 'none'
    expect(manager.setCanvasHingePreset(canvas.id, 'none')).toBe(true);
    const reset = manager.getCanvas(canvas.id)!;
    expect(reset.hinge?.enabled).toBe(false);
    expect(reset.hinge?.angle).toBe(0);
    const restoredLeft = manager.canvasLocalToWorld(canvas.id, [-width / 2, 0, 0])!;
    expect(restoredLeft[0]).toBeCloseTo(-width / 2, 5);
    expect(restoredLeft[1]).toBeCloseTo(0, 5);
    expect(restoredLeft[2]).toBeCloseTo(0, 5);
  });

  it('round-trips worldToCanvasLocal, canvasLocalToWorld, raycastActiveCanvas, and pickCanvasAtRay at angle PI/3', () => {
    const camera = makeFrontCamera();
    const width = 4;
    const height = 2;
    const canvas = manager.createViewAlignedCanvas(
      camera,
      new THREE.Vector3(0, 0, 0),
      'Hinged Panel',
      [width, height],
    );

    manager.transformCanvas(canvas.id, [1, 2, -3], [0, Math.PI / 6, 0], [1, 1, 1]);
    manager.setCanvasHingePreset(canvas.id, 'bottom');
    const angle = Math.PI / 3;
    manager.setCanvasHingeAngle(canvas.id, angle);

    const localPt: [number, number, number] = [0.75, 0.5, 0];
    const worldPt = manager.canvasLocalToWorld(canvas.id, localPt)!;
    const roundTrip = manager.worldToCanvasLocal(canvas.id, worldPt)!;
    expect(roundTrip[0]).toBeCloseTo(localPt[0], 5);
    expect(roundTrip[1]).toBeCloseTo(localPt[1], 5);
    expect(roundTrip[2]).toBeCloseTo(localPt[2], 5);

    // Build a ray along the rotated plane's world normal pointing right through worldPt
    const contentGroup = manager.getCanvasGroup(canvas.id)!;
    const worldQuat = new THREE.Quaternion();
    contentGroup.getWorldQuaternion(worldQuat);
    const planeNormal = new THREE.Vector3(0, 0, 1).applyQuaternion(worldQuat).normalize();
    const origin = new THREE.Vector3(...worldPt).addScaledVector(planeNormal, 5);
    const dir = planeNormal.clone().negate();
    const ray = new THREE.Ray(origin, dir);

    const hit = manager.raycastActiveCanvas(ray);
    expect(hit).not.toBeNull();
    expect(hit!.canvasId).toBe(canvas.id);
    expect(hit!.localPos[0]).toBeCloseTo(localPt[0], 5);
    expect(hit!.localPos[1]).toBeCloseTo(localPt[1], 5);
    expect(hit!.localPos[2]).toBeCloseTo(0, 5);
    expect(hit!.worldPos[0]).toBeCloseTo(worldPt[0], 5);
    expect(hit!.worldPos[1]).toBeCloseTo(worldPt[1], 5);
    expect(hit!.worldPos[2]).toBeCloseTo(worldPt[2], 5);
    expect(hit!.worldNormal[0]).toBeCloseTo(planeNormal.x, 5);
    expect(hit!.worldNormal[1]).toBeCloseTo(planeNormal.y, 5);
    expect(hit!.worldNormal[2]).toBeCloseTo(planeNormal.z, 5);

    expect(manager.pickCanvasAtRay(ray)).toBe(canvas.id);

    // A ray grazing straight at the old un-rotated top edge should miss the swung panel
    const unhingedTopRay = new THREE.Ray(
      new THREE.Vector3(1, 3, 2),
      new THREE.Vector3(0, 0, -1),
    );
    expect(manager.pickCanvasAtRay(unhingedTopRay)).toBeNull();
  });

  it('keeps transformCanvas on outerGroup, returns contentGroup from getCanvasGroup, manages hinge line overlay & disposal', () => {
    const camera = makeFrontCamera();
    const canvas = manager.createViewAlignedCanvas(
      camera,
      new THREE.Vector3(0, 0, 0),
      'Door',
      [3, 2],
    );

    const contentGroup = manager.getCanvasGroup(canvas.id)!;
    const pivotGroup = contentGroup.parent!;
    const outerGroup = pivotGroup.parent!;
    expect(outerGroup.parent).toBe(manager.root);

    manager.transformCanvas(canvas.id, [5, -2, 1], [0, Math.PI / 4, 0], [1, 1, 1]);
    expect(outerGroup.position.toArray()).toEqual([5, -2, 1]);
    expect(outerGroup.rotation.y).toBeCloseTo(Math.PI / 4, 5);
    expect(contentGroup.rotation.y).toBeCloseTo(0, 5);

    // setCanvasVisible updates both outerGroup and contentGroup
    manager.setCanvasVisible(canvas.id, false);
    expect(outerGroup.visible).toBe(false);
    expect(contentGroup.visible).toBe(false);
    manager.setCanvasVisible(canvas.id, true);
    expect(outerGroup.visible).toBe(true);
    expect(contentGroup.visible).toBe(true);

    // Hinge line overlay is hidden initially, visible & tagged when enabled, hidden on 'none'
    const overlay = manager.getOverlayObjects()[0];
    const hingeLine = findHingeLine(overlay, canvas.id);
    expect(hingeLine).toBeDefined();
    expect(hingeLine!.userData.isCanvasOverlay).toBe(true);
    expect(hingeLine!.material).toBeInstanceOf(THREE.LineDashedMaterial);
    expect(hingeLine!.visible).toBe(false);

    manager.setCanvasHingePreset(canvas.id, 'left');
    expect(hingeLine!.visible).toBe(true);
    expect(hingeLine!.userData.isCanvasOverlay).toBe(true);

    const geoDispose = vi.spyOn(hingeLine!.geometry, 'dispose');
    const matDispose = vi.spyOn(hingeLine!.material as THREE.Material, 'dispose');

    manager.setCanvasHingePreset(canvas.id, 'none');
    expect(hingeLine!.visible).toBe(false);

    expect(manager.deleteCanvas(canvas.id)).toBe(true);
    expect(manager.root.children).toHaveLength(0);
    expect(geoDispose).toHaveBeenCalledTimes(1);
    expect(matDispose).toHaveBeenCalledTimes(1);
  });

  it('snapshots and applies transient hinge angles without mutating persisted state, and round-trips hydrate', () => {
    const camera = makeFrontCamera();
    const lid = manager.createViewAlignedCanvas(
      camera,
      new THREE.Vector3(0, 0, 0),
      'Lid',
      [4, 2],
    );
    const body = manager.createParallelCanvas(lid.id, -1, 'Body')!;
    manager.setCanvasHingePreset(lid.id, 'bottom');
    manager.setCanvasHingeAngle(lid.id, 0.25);

    expect(manager.getHingeAnglesSnapshot()).toEqual({ [lid.id]: 0.25 });
    expect(body.id in manager.getHingeAnglesSnapshot()).toBe(false);

    // Apply transient preview angle without mutating persisted hinge.angle
    manager.applyTransientHingeAngles({ [lid.id]: Math.PI / 2 });
    expect(manager.getCanvas(lid.id)!.hinge!.angle).toBeCloseTo(0.25, 6);
    const swungTop = manager.canvasLocalToWorld(lid.id, [0, 1, 0])!;
    expect(swungTop[2]).toBeCloseTo(2, 5);

    // Passing empty map restores enabled canvas back to persisted angle
    manager.applyTransientHingeAngles({});
    const restoredAfterEmpty = manager.canvasLocalToWorld(lid.id, [0, 1, 0])!;
    expect(restoredAfterEmpty[2]).toBeCloseTo(2 * Math.sin(0.25), 5);

    // Passing null restores persisted angle cleanly too
    manager.applyTransientHingeAngles({ [lid.id]: Math.PI / 2 });
    manager.applyTransientHingeAngles(null);
    const restoredAfterNull = manager.canvasLocalToWorld(lid.id, [0, 1, 0])!;
    expect(restoredAfterNull[2]).toBeCloseTo(2 * Math.sin(0.25), 5);

    // Serialize & hydrate reconstructs pivot, quaternion, and hinge line immediately
    const serialized = manager.serialize();
    const restored = new CanvasPlaneManager();
    restored.hydrate(serialized);
    expect(restored.getCanvas(lid.id)!.hinge).toEqual({
      enabled: true,
      pivot: [0, -1, 0],
      axis: [1, 0, 0],
      angle: 0.25,
    });
    const hydratedTop = restored.canvasLocalToWorld(lid.id, [0, 1, 0])!;
    expect(hydratedTop[2]).toBeCloseTo(2 * Math.sin(0.25), 5);
    const hydratedOverlay = restored
      .getOverlayObjects()
      .find((obj) => obj.userData.canvasId === lid.id)!;
    expect(findHingeLine(hydratedOverlay, lid.id)?.visible).toBe(true);
    restored.dispose();
  });
});

describe('BookmarkSequencer — Hinge Angle Interpolation', () => {
  it('returns null transientHingeAngles when bookmarks contain no hingeAngles', () => {
    const seq = new BookmarkSequencer();
    const bm = seq.addBookmark({
      name: 'Plain',
      camera: makeCamera({ azimuth: 1 }),
      thumbnailDataUrl: null,
      transitionMs: 1000,
    });
    expect(seq.flyToBookmark(bm.id, makeCamera(), makeEnv())).toBe(true);
    const mid = seq.tick(0.5)!;
    expect(mid.transientHingeAngles).toBeNull();
    expect(seq.getTransientHingeAngles()).toBeNull();
  });

  it('smoothly interpolates hingeAngles with cubicInOut (PI/4 at t=0.5) and seeds seamlessly after pause', () => {
    const seq = new BookmarkSequencer();
    const cam1 = makeCamera({ azimuth: 0 });
    const cam2 = makeCamera({ azimuth: 1 });
    const cam3 = makeCamera({ azimuth: 2 });
    const env = makeEnv();

    const bm1 = seq.addBookmark({
      name: 'Closed',
      camera: cam1,
      thumbnailDataUrl: null,
      transitionMs: 1000,
      hingeAngles: { 'canvas-1': 0 },
    });
    const bm2 = seq.addBookmark({
      name: 'Half Open',
      camera: cam2,
      thumbnailDataUrl: null,
      transitionMs: 1000,
      hingeAngles: { 'canvas-1': Math.PI / 2 },
    });
    seq.addBookmark({
      name: 'Full Open',
      camera: cam3,
      thumbnailDataUrl: null,
      transitionMs: 1000,
      hingeAngles: { 'canvas-1': Math.PI },
    });

    // Arrive at bookmark 1 (closed: 0 rad)
    expect(seq.flyToBookmark(bm1.id, cam1, env)).toBe(true);
    const atClosed = seq.tick(1.0)!;
    expect(atClosed.transientHingeAngles).toEqual({ 'canvas-1': 0 });

    // stepNext to bookmark 2 (open: PI/2 rad): midpoint t=0.5 -> PI/4, quarter t=0.25 -> cubicInOut(0.25) * PI/2
    expect(seq.stepNext(cam1, env)).toBe(true);
    const quarter = seq.tick(0.25)!;
    expect(quarter.transientHingeAngles?.['canvas-1']).toBeCloseTo(
      0.0625 * (Math.PI / 2),
      5,
    );
    const mid = seq.tick(0.25)!;
    expect(mid.progress).toBeCloseTo(0.5, 5);
    expect(mid.transientHingeAngles?.['canvas-1']).toBeCloseTo(Math.PI / 4, 5);

    // Pause mid-flight and verify defensive clone on getTransientHingeAngles
    seq.pause();
    const pausedSnapshot = seq.getTransientHingeAngles()!;
    expect(pausedSnapshot['canvas-1']).toBeCloseTo(Math.PI / 4, 5);
    pausedSnapshot['canvas-1'] = 999;
    expect(seq.getTransientHingeAngles()!['canvas-1']).toBeCloseTo(Math.PI / 4, 5);

    // Resume play() from paused midpoint: must seed from PI/4 without snapping back to 0
    expect(seq.play(mid.camera, env)).toBe(true);
    const earlyResume = seq.tick(0.1)!;
    expect(earlyResume.transientHingeAngles?.['canvas-1']).toBeGreaterThanOrEqual(
      Math.PI / 4,
    );
    expect(earlyResume.transientHingeAngles?.['canvas-1']).toBeLessThan(Math.PI / 2);

    // Finish bm2 segment, then advance into bm3 segment smoothly toward PI
    const endBm2 = seq.tick(0.9)!;
    expect(endBm2.transientHingeAngles?.['canvas-1']).toBeCloseTo(Math.PI / 2, 5);
    expect(seq.isPlaying()).toBe(true);

    const midBm3 = seq.tick(0.5)!;
    expect(midBm3.transientHingeAngles?.['canvas-1']).toBeCloseTo((3 * Math.PI) / 4, 5);

    const endBm3 = seq.tick(0.5)!;
    expect(endBm3.transientHingeAngles?.['canvas-1']).toBeCloseTo(Math.PI, 5);
    expect(seq.isPlaying()).toBe(false);

    // Clear / stop clears transient hinge angles
    seq.clearTransientHingeAngles();
    expect(seq.getTransientHingeAngles()).toBeNull();

    // Jumping directly from bm2 to bm1 seeds from active transient angle
    expect(seq.flyToBookmark(bm2.id, cam1, env)).toBe(true);
    seq.tick(1.0);
    expect(seq.flyToBookmark(bm1.id, cam2, env)).toBe(true);
    const reverseMid = seq.tick(0.5)!;
    expect(reverseMid.transientHingeAngles?.['canvas-1']).toBeCloseTo(Math.PI / 4, 5);

    seq.stop();
    expect(seq.getTransientHingeAngles()).toBeNull();
  });

  it('blends back toward base hinge angles or 0 when stepping to a bookmark without hingeAngles', () => {
    const seq = new BookmarkSequencer();
    const cam1 = makeCamera({ azimuth: 0 });
    const cam2 = makeCamera({ azimuth: 1 });
    const env = makeEnv();

    const hinged = seq.addBookmark({
      name: 'Open',
      camera: cam1,
      thumbnailDataUrl: null,
      transitionMs: 1000,
      hingeAngles: { 'canvas-1': Math.PI / 2 },
    });
    seq.addBookmark({
      name: 'Unconstrained',
      camera: cam2,
      thumbnailDataUrl: null,
      transitionMs: 1000,
    });

    expect(seq.flyToBookmark(hinged.id, cam1, env)).toBe(true);
    seq.tick(1.0);

    // Step to bookmark without hingeAngles (omitting currentHingeAngles -> blends toward 0, ends null)
    expect(seq.stepNext(cam1, env)).toBe(true);
    const mid = seq.tick(0.5)!;
    expect(mid.transientHingeAngles?.['canvas-1']).toBeCloseTo(Math.PI / 4, 5);
    const end = seq.tick(0.5)!;
    expect(end.transientHingeAngles).toBeNull();
    expect(seq.getTransientHingeAngles()).toBeNull();

    // With explicit currentHingeAngles base, blends smoothly toward persisted base value
    expect(seq.flyToBookmark(hinged.id, cam1, env, { 'canvas-1': 0.2 })).toBe(true);
    const openMid = seq.tick(0.5)!;
    expect(openMid.transientHingeAngles?.['canvas-1']).toBeCloseTo(
      (0.2 + Math.PI / 2) / 2,
      5,
    );
    seq.tick(0.5);
    expect(seq.stepNext(cam1, env, { 'canvas-1': 0.2 })).toBe(true);
    const backMid = seq.tick(0.5)!;
    expect(backMid.transientHingeAngles?.['canvas-1']).toBeCloseTo(
      (Math.PI / 2 + 0.2) / 2,
      5,
    );
    const backEnd = seq.tick(0.5)!;
    expect(backEnd.transientHingeAngles).toBeNull();
  });
});
