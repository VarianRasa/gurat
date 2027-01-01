import * as THREE from 'three';
import type { MeasurementConfig, MeasurementUnit, Vec3 } from '../core/types';
import {
  MIN_CALIBRATION_WORLD_DIST,
  calibrateFromTwoPoints,
  createDefaultMeasurementConfig,
  measureChainedDimensions,
  worldDistance3D,
  type CalibrationResult,
} from '../measurement/MeasurementEngine';

export type CanvasMeasureMode = 'none' | 'calibrate' | 'chain';

export interface CanvasMeasureState {
  mode: CanvasMeasureMode;
  points: Vec3[];
  hoverPoint: Vec3 | null;
  worldDistance: number;
  totalMeters: number | null;
  awaitingInput: boolean;
  segmentMeters: number[];
  segmentLabels: string[];
  totalLabel: string | null;
  hasRoundingMismatch: boolean;
}

const MARKER_RADIUS = 0.065;
const HOVER_MARKER_RADIUS = 0.05;
const OVERLAY_RENDER_ORDER = 999;

function isFiniteVec3(v: Vec3): boolean {
  return Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
}

function cloneVec3(v: Vec3): Vec3 {
  return [v[0], v[1], v[2]];
}

export class CanvasMeasureController {
  public readonly root: THREE.Group;

  private mode: CanvasMeasureMode = 'none';
  private points: Vec3[] = [];
  private hoverPoint: Vec3 | null = null;
  private measurement: MeasurementConfig;
  private disposed = false;

  // Shared static geometries/materials disposed in dispose()
  private readonly pointSphereGeo: THREE.SphereGeometry;
  private readonly hoverSphereGeo: THREE.SphereGeometry;
  private readonly pointMaterial: THREE.MeshBasicMaterial;
  private readonly hoverMaterial: THREE.MeshBasicMaterial;
  private readonly solidLineMaterial: THREE.LineBasicMaterial;
  private readonly previewLineMaterial: THREE.LineDashedMaterial;

  // Dynamic geometries created during overlay rebuilds
  private dynamicGeometries: THREE.BufferGeometry[] = [];
  private listeners = new Set<(state: CanvasMeasureState) => void>();

  constructor(measurement?: MeasurementConfig) {
    this.measurement = measurement
      ? {
          ...measurement,
          referenceOrigin: cloneVec3(measurement.referenceOrigin),
        }
      : createDefaultMeasurementConfig();

    this.root = new THREE.Group();
    this.root.name = 'gurat-measure-overlay';
    this.root.visible = false;
    this.root.renderOrder = OVERLAY_RENDER_ORDER;

    this.pointSphereGeo = new THREE.SphereGeometry(MARKER_RADIUS, 16, 12);
    this.hoverSphereGeo = new THREE.SphereGeometry(HOVER_MARKER_RADIUS, 12, 10);

    this.pointMaterial = new THREE.MeshBasicMaterial({
      color: 0x2563eb,
      depthTest: false,
      transparent: true,
      opacity: 0.96,
    });
    this.hoverMaterial = new THREE.MeshBasicMaterial({
      color: 0x0ea5e9,
      depthTest: false,
      transparent: true,
      opacity: 0.85,
    });
    this.solidLineMaterial = new THREE.LineBasicMaterial({
      color: 0x2563eb,
      depthTest: false,
      transparent: true,
      opacity: 0.95,
    });
    this.previewLineMaterial = new THREE.LineDashedMaterial({
      color: 0x0ea5e9,
      dashSize: 0.14,
      gapSize: 0.08,
      depthTest: false,
      transparent: true,
      opacity: 0.85,
    });
  }

  public subscribe(listener: (state: CanvasMeasureState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public setMeasurement(measurement: MeasurementConfig): void {
    this.measurement = {
      ...measurement,
      referenceOrigin: cloneVec3(measurement.referenceOrigin),
    };
    this.emit();
  }

  public setMode(mode: CanvasMeasureMode): void {
    if (this.disposed) return;
    this.mode = mode;
    this.points = [];
    this.hoverPoint = null;
    this.rebuildOverlay();
    this.emit();
  }

  public setHoverPoint(pt: Vec3 | null): void {
    if (this.disposed || this.mode === 'none') return;
    if (pt !== null && !isFiniteVec3(pt)) return;
    this.hoverPoint = pt ? cloneVec3(pt) : null;
    this.rebuildOverlay();
    this.emit();
  }

  public pickPoint(pt: Vec3): CanvasMeasureState {
    if (this.disposed || this.mode === 'none' || !isFiniteVec3(pt)) {
      return this.getState();
    }

    const next = cloneVec3(pt);

    if (this.mode === 'calibrate') {
      if (this.points.length === 0 || this.points.length >= 2) {
        this.points = [next];
      } else {
        const dist = worldDistance3D(this.points[0], next);
        if (dist >= MIN_CALIBRATION_WORLD_DIST) {
          this.points = [this.points[0], next];
          this.hoverPoint = null;
        }
      }
    } else if (this.mode === 'chain') {
      if (this.points.length === 0) {
        this.points = [next];
      } else {
        const prev = this.points[this.points.length - 1];
        if (worldDistance3D(prev, next) >= MIN_CALIBRATION_WORLD_DIST) {
          this.points = [...this.points, next];
        }
      }
    }

    this.rebuildOverlay();
    const state = this.getState();
    this.emit(state);
    return state;
  }

  public computeCalibration(
    realMeters: number,
    displayUnit: MeasurementUnit = this.measurement.displayUnit,
  ): CalibrationResult {
    if (this.points.length < 2) {
      return {
        ok: false,
        error: 'Pick two points on the canvas before applying calibration.',
      };
    }
    return calibrateFromTwoPoints(this.points[0], this.points[1], realMeters, displayUnit);
  }

  public clearPoints(): void {
    if (this.disposed) return;
    this.points = [];
    this.hoverPoint = null;
    this.rebuildOverlay();
    this.emit();
  }

  public reset(): void {
    if (this.disposed) return;
    this.mode = 'none';
    this.points = [];
    this.hoverPoint = null;
    this.rebuildOverlay();
    this.emit();
  }

  public getState(): CanvasMeasureState {
    const clonedPoints = this.points.map(cloneVec3);
    const clonedHover = this.hoverPoint ? cloneVec3(this.hoverPoint) : null;

    if (this.mode === 'none') {
      return {
        mode: 'none',
        points: [],
        hoverPoint: null,
        worldDistance: 0,
        totalMeters: null,
        awaitingInput: false,
        segmentMeters: [],
        segmentLabels: [],
        totalLabel: null,
        hasRoundingMismatch: false,
      };
    }

    const calibrated =
      this.measurement.calibrated &&
      Number.isFinite(this.measurement.metersPerWorldUnit) &&
      this.measurement.metersPerWorldUnit > 0;

    if (this.mode === 'calibrate') {
      let worldDistance = 0;
      if (clonedPoints.length >= 2) {
        worldDistance = worldDistance3D(clonedPoints[0], clonedPoints[1]);
      } else if (clonedPoints.length === 1 && clonedHover) {
        worldDistance = worldDistance3D(clonedPoints[0], clonedHover);
      }

      const awaitingInput =
        clonedPoints.length >= 2 && worldDistance >= MIN_CALIBRATION_WORLD_DIST;
      const totalMeters =
        calibrated && worldDistance > 0
          ? worldDistance * this.measurement.metersPerWorldUnit
          : null;

      return {
        mode: 'calibrate',
        points: clonedPoints,
        hoverPoint: clonedHover,
        worldDistance,
        totalMeters,
        awaitingInput,
        segmentMeters: totalMeters !== null ? [totalMeters] : [],
        segmentLabels: [],
        totalLabel: null,
        hasRoundingMismatch: false,
      };
    }

    // Chain mode: compute exact full-precision running segment distances and total
    let worldDistance = 0;
    if (clonedPoints.length >= 2) {
      for (let i = 1; i < clonedPoints.length; i++) {
        worldDistance += worldDistance3D(clonedPoints[i - 1], clonedPoints[i]);
      }
    } else if (clonedPoints.length === 1 && clonedHover) {
      worldDistance = worldDistance3D(clonedPoints[0], clonedHover);
    }

    if (calibrated && clonedPoints.length >= 2) {
      const summary = measureChainedDimensions(clonedPoints, this.measurement);
      return {
        mode: 'chain',
        points: clonedPoints,
        hoverPoint: clonedHover,
        worldDistance,
        totalMeters: summary.totalMeters,
        awaitingInput: false,
        segmentMeters: summary.segmentMeters,
        segmentLabels: summary.hasRoundingMismatch
          ? summary.highPrecisionSegmentLabels
          : summary.segmentLabels,
        totalLabel: summary.hasRoundingMismatch
          ? summary.highPrecisionTotalLabel
          : summary.totalLabel,
        hasRoundingMismatch: summary.hasRoundingMismatch,
      };
    }

    const totalMeters =
      calibrated && worldDistance > 0
        ? worldDistance * this.measurement.metersPerWorldUnit
        : null;

    return {
      mode: 'chain',
      points: clonedPoints,
      hoverPoint: clonedHover,
      worldDistance,
      totalMeters,
      awaitingInput: false,
      segmentMeters: [],
      segmentLabels: [],
      totalLabel: null,
      hasRoundingMismatch: false,
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearOverlayChildren();
    this.pointSphereGeo.dispose();
    this.hoverSphereGeo.dispose();
    this.pointMaterial.dispose();
    this.hoverMaterial.dispose();
    this.solidLineMaterial.dispose();
    this.previewLineMaterial.dispose();
    this.listeners.clear();
    this.mode = 'none';
    this.points = [];
    this.hoverPoint = null;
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

    if (this.mode === 'none') {
      this.root.visible = false;
      return;
    }

    this.root.visible = true;

    // 1. Endpoint spheres for all picked points
    for (let i = 0; i < this.points.length; i++) {
      const p = this.points[i];
      const sphere = new THREE.Mesh(this.pointSphereGeo, this.pointMaterial);
      sphere.name = `measure-point-${i}`;
      sphere.position.set(p[0], p[1], p[2]);
      sphere.renderOrder = OVERLAY_RENDER_ORDER + 2;
      this.root.add(sphere);
    }

    // 2. Solid ruler polyline connecting picked points
    if (this.points.length >= 2) {
      const positions = new Float32Array(this.points.length * 3);
      for (let i = 0; i < this.points.length; i++) {
        positions[i * 3] = this.points[i][0];
        positions[i * 3 + 1] = this.points[i][1];
        positions[i * 3 + 2] = this.points[i][2];
      }
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      this.dynamicGeometries.push(lineGeo);

      const line = new THREE.Line(lineGeo, this.solidLineMaterial);
      line.name = 'measure-segments';
      line.renderOrder = OVERLAY_RENDER_ORDER + 1;
      this.root.add(line);
    }

    // 3. Hover cursor marker and dashed preview line from last picked point
    const showHover =
      this.hoverPoint !== null &&
      !(this.mode === 'calibrate' && this.points.length >= 2);

    if (showHover && this.hoverPoint) {
      const hoverSphere = new THREE.Mesh(this.hoverSphereGeo, this.hoverMaterial);
      hoverSphere.name = 'measure-hover-point';
      hoverSphere.position.set(this.hoverPoint[0], this.hoverPoint[1], this.hoverPoint[2]);
      hoverSphere.renderOrder = OVERLAY_RENDER_ORDER + 2;
      this.root.add(hoverSphere);

      if (this.points.length >= 1) {
        const last = this.points[this.points.length - 1];
        const previewPositions = new Float32Array([
          last[0],
          last[1],
          last[2],
          this.hoverPoint[0],
          this.hoverPoint[1],
          this.hoverPoint[2],
        ]);
        const previewGeo = new THREE.BufferGeometry();
        previewGeo.setAttribute('position', new THREE.BufferAttribute(previewPositions, 3));
        this.dynamicGeometries.push(previewGeo);

        const previewLine = new THREE.Line(previewGeo, this.previewLineMaterial);
        previewLine.name = 'measure-hover-preview';
        previewLine.computeLineDistances();
        previewLine.renderOrder = OVERLAY_RENDER_ORDER + 1;
        this.root.add(previewLine);
      }
    }
  }

  private emit(snapshot?: CanvasMeasureState): void {
    if (this.listeners.size === 0) return;
    const state = snapshot ?? this.getState();
    for (const listener of this.listeners) {
      listener(state);
    }
  }
}
