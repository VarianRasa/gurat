import * as THREE from 'three';
import type { ExtrudedVolumeData, MeasurementConfig } from '../core/types';
import { createDefaultMeasurementConfig } from '../measurement/MeasurementEngine';
import { buildParametricVolumeGeometry } from './ParametricVolumeEngine';

export const MIN_PUSH_PULL_HEIGHT_METERS = 0.1;
export const MAX_PUSH_PULL_HEIGHT_METERS = 100;
export const MIN_WALL_THICKNESS_METERS = 0;
export const MAX_WALL_THICKNESS_METERS = 5;

const DRAG_WORLD_UNITS_PER_PX_PER_UNIT_DIST = 0.0025;
const OVERLAY_RENDER_ORDER = 995;

export interface VolumePushPullState {
  active: boolean;
  volumeId: string | null;
  volumeName: string;
  baseHeightMeters: number;
  previewHeightMeters: number;
  wallThicknessMeters: number;
}

export function clampPushPullHeight(heightMeters: number): number {
  if (!Number.isFinite(heightMeters)) return MIN_PUSH_PULL_HEIGHT_METERS;
  if (heightMeters < MIN_PUSH_PULL_HEIGHT_METERS) return MIN_PUSH_PULL_HEIGHT_METERS;
  if (heightMeters > MAX_PUSH_PULL_HEIGHT_METERS) return MAX_PUSH_PULL_HEIGHT_METERS;
  return heightMeters;
}

function clampWallThickness(thicknessMeters: number): number {
  if (!Number.isFinite(thicknessMeters)) return 0;
  if (thicknessMeters < MIN_WALL_THICKNESS_METERS) return MIN_WALL_THICKNESS_METERS;
  if (thicknessMeters > MAX_WALL_THICKNESS_METERS) return MAX_WALL_THICKNESS_METERS;
  return thicknessMeters;
}

/**
 * Converts a vertical pointer drag into a smooth real-world meter height delta.
 * Dragging upward (currentScreenY < startScreenY) returns a positive delta.
 */
export function computePushPullHeightDelta(
  startScreenY: number,
  currentScreenY: number,
  cameraDistance: number,
  metersPerWorldUnit: number,
): number {
  if (
    !Number.isFinite(startScreenY) ||
    !Number.isFinite(currentScreenY) ||
    !Number.isFinite(cameraDistance) ||
    !Number.isFinite(metersPerWorldUnit)
  ) {
    return 0;
  }

  const safeDistance = Math.max(0.5, cameraDistance);
  const safeMetersPerUnit = metersPerWorldUnit > 0 ? metersPerWorldUnit : 1;
  const deltaPx = startScreenY - currentScreenY;
  const rawMeters =
    deltaPx * safeDistance * DRAG_WORLD_UNITS_PER_PX_PER_UNIT_DIST * safeMetersPerUnit;

  const maxSpan = MAX_PUSH_PULL_HEIGHT_METERS - MIN_PUSH_PULL_HEIGHT_METERS;
  if (rawMeters > maxSpan) return maxSpan;
  if (rawMeters < -maxSpan) return -maxSpan;
  return rawMeters === 0 ? 0 : rawMeters;
}

export class VolumePushPullController {
  public readonly root: THREE.Group;

  private activeVolume: ExtrudedVolumeData | null = null;
  private measurement: MeasurementConfig = createDefaultMeasurementConfig();
  private baseHeightMeters = 0;
  private previewHeightMeters = 0;
  private wallThicknessMeters = 0;
  private dragStartScreenY: number | null = null;
  private dragAnchorHeightMeters = 0;
  private disposed = false;

  private readonly edgeMaterial: THREE.LineBasicMaterial;
  private readonly ghostMaterial: THREE.MeshBasicMaterial;
  private dynamicGeometries: THREE.BufferGeometry[] = [];
  private listeners = new Set<(state: VolumePushPullState) => void>();

  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'gurat-pushpull-overlay';
    this.root.visible = false;
    this.root.renderOrder = OVERLAY_RENDER_ORDER;

    this.edgeMaterial = new THREE.LineBasicMaterial({
      color: 0x2563eb,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    this.ghostMaterial = new THREE.MeshBasicMaterial({
      color: 0x3b82f6,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }

  public subscribe(listener: (state: VolumePushPullState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public start(volume: ExtrudedVolumeData, measurement?: MeasurementConfig): VolumePushPullState {
    if (this.disposed) return this.getState();

    this.activeVolume = {
      ...volume,
      planeOrigin: [volume.planeOrigin[0], volume.planeOrigin[1], volume.planeOrigin[2]],
      planeNormal: [volume.planeNormal[0], volume.planeNormal[1], volume.planeNormal[2]],
      planeTangent: [volume.planeTangent[0], volume.planeTangent[1], volume.planeTangent[2]],
      contour: volume.contour.map(([u, v]) => [u, v]),
      openings: volume.openings.map((o) => ({ ...o })),
      material: { ...volume.material },
    };
    this.measurement = measurement
      ? {
          ...measurement,
          referenceOrigin: [
            measurement.referenceOrigin[0],
            measurement.referenceOrigin[1],
            measurement.referenceOrigin[2],
          ],
        }
      : createDefaultMeasurementConfig();

    this.baseHeightMeters = clampPushPullHeight(volume.heightMeters);
    this.previewHeightMeters = this.baseHeightMeters;
    this.wallThicknessMeters = clampWallThickness(volume.wallThicknessMeters);
    this.dragStartScreenY = null;
    this.dragAnchorHeightMeters = this.previewHeightMeters;

    this.rebuildOverlay();
    const state = this.getState();
    this.emit(state);
    return state;
  }

  public beginDrag(startScreenY: number): void {
    if (this.disposed || !this.activeVolume || !Number.isFinite(startScreenY)) return;
    this.dragStartScreenY = startScreenY;
    this.dragAnchorHeightMeters = this.previewHeightMeters;
  }

  public updateDrag(currentScreenY: number, cameraDistance: number): VolumePushPullState {
    if (this.disposed || !this.activeVolume || this.dragStartScreenY === null) {
      return this.getState();
    }

    const mPerUnit =
      this.measurement.calibrated && this.measurement.metersPerWorldUnit > 0
        ? this.measurement.metersPerWorldUnit
        : 1;

    const delta = computePushPullHeightDelta(
      this.dragStartScreenY,
      currentScreenY,
      cameraDistance,
      mPerUnit,
    );
    const nextHeight = clampPushPullHeight(this.dragAnchorHeightMeters + delta);
    this.previewHeightMeters = Math.round(nextHeight * 1000) / 1000;

    this.rebuildOverlay();
    const state = this.getState();
    this.emit(state);
    return state;
  }

  public endDrag(): void {
    this.dragStartScreenY = null;
    this.dragAnchorHeightMeters = this.previewHeightMeters;
  }

  public setPreviewHeight(heightMeters: number): VolumePushPullState {
    if (this.disposed || !this.activeVolume) return this.getState();
    this.previewHeightMeters = clampPushPullHeight(heightMeters);
    this.dragAnchorHeightMeters = this.previewHeightMeters;
    this.rebuildOverlay();
    const state = this.getState();
    this.emit(state);
    return state;
  }

  public setWallThickness(thicknessMeters: number): VolumePushPullState {
    if (this.disposed || !this.activeVolume) return this.getState();
    this.wallThicknessMeters = clampWallThickness(thicknessMeters);
    this.rebuildOverlay();
    const state = this.getState();
    this.emit(state);
    return state;
  }

  public getPreviewVolume(): ExtrudedVolumeData | null {
    if (!this.activeVolume) return null;
    return {
      ...this.activeVolume,
      heightMeters: this.previewHeightMeters,
      wallThicknessMeters: this.wallThicknessMeters,
    };
  }

  public finish(): {
    volumeId: string;
    heightMeters: number;
    wallThicknessMeters: number;
  } | null {
    if (!this.activeVolume) return null;
    const result = {
      volumeId: this.activeVolume.id,
      heightMeters: this.previewHeightMeters,
      wallThicknessMeters: this.wallThicknessMeters,
    };
    this.cancel();
    return result;
  }

  public cancel(): void {
    if (this.disposed) return;
    this.activeVolume = null;
    this.baseHeightMeters = 0;
    this.previewHeightMeters = 0;
    this.wallThicknessMeters = 0;
    this.dragStartScreenY = null;
    this.dragAnchorHeightMeters = 0;
    this.clearOverlayChildren();
    this.root.visible = false;
    this.emit();
  }

  public getState(): VolumePushPullState {
    if (!this.activeVolume) {
      return {
        active: false,
        volumeId: null,
        volumeName: '',
        baseHeightMeters: 0,
        previewHeightMeters: 0,
        wallThicknessMeters: 0,
      };
    }
    return {
      active: true,
      volumeId: this.activeVolume.id,
      volumeName: this.activeVolume.name,
      baseHeightMeters: this.baseHeightMeters,
      previewHeightMeters: this.previewHeightMeters,
      wallThicknessMeters: this.wallThicknessMeters,
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearOverlayChildren();
    this.edgeMaterial.dispose();
    this.ghostMaterial.dispose();
    this.listeners.clear();
    this.activeVolume = null;
    this.root.visible = false;
  }

  private clearOverlayChildren(): void {
    for (const geo of this.dynamicGeometries) {
      geo.dispose();
    }
    this.dynamicGeometries = [];
    while (this.root.children.length > 0) {
      this.root.remove(this.root.children[this.root.children.length - 1]);
    }
  }

  private rebuildOverlay(): void {
    this.clearOverlayChildren();

    const preview = this.getPreviewVolume();
    if (!preview) {
      this.root.visible = false;
      return;
    }

    let built = buildParametricVolumeGeometry(preview, this.measurement);
    if (!built.ok && preview.wallThicknessMeters > 0) {
      // Fallback to zero wall thickness highlight if draft thickness collapses contour
      built = buildParametricVolumeGeometry(
        { ...preview, wallThicknessMeters: 0, openings: [] },
        this.measurement,
      );
    }

    if (!built.ok) {
      this.root.visible = false;
      return;
    }

    this.root.visible = true;
    this.dynamicGeometries.push(built.geometry);

    const ghostMesh = new THREE.Mesh(built.geometry, this.ghostMaterial);
    ghostMesh.name = 'pushpull-ghost-volume';
    ghostMesh.renderOrder = OVERLAY_RENDER_ORDER;
    this.root.add(ghostMesh);

    const edgesGeo = new THREE.EdgesGeometry(built.geometry, 25);
    this.dynamicGeometries.push(edgesGeo);

    const edgeLines = new THREE.LineSegments(edgesGeo, this.edgeMaterial);
    edgeLines.name = 'pushpull-edge-highlight';
    edgeLines.renderOrder = OVERLAY_RENDER_ORDER + 1;
    this.root.add(edgeLines);
  }

  private emit(snapshot?: VolumePushPullState): void {
    if (this.listeners.size === 0) return;
    const state = snapshot ?? this.getState();
    for (const listener of this.listeners) {
      listener(state);
    }
  }
}
