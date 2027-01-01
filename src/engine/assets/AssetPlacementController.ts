import * as THREE from 'three';
import type {
  AssetDefinitionData,
  MeasurementConfig,
  Vec3,
} from '../core/types';
import { createDefaultMeasurementConfig } from '../measurement/MeasurementEngine';
import { buildAssetDefinitionGeometry } from './AssetLibrary';

const DEG_TO_RAD = Math.PI / 180;
const OVERLAY_RENDER_ORDER = 996;
const FOOTPRINT_Y_OFFSET = 0.005;

export interface AssetPlacementState {
  active: boolean;
  definitionId: string | null;
  assetName: string;
  widthMeters: number;
  depthMeters: number;
  heightMeters: number;
  position: Vec3;
  rotationYRad: number;
}

function isFiniteVec3(v: Vec3): boolean {
  return Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
}

function normalizeRadians(rad: number): number {
  const twoPi = Math.PI * 2;
  let out = rad % twoPi;
  if (out > Math.PI) out -= twoPi;
  if (out <= -Math.PI) out += twoPi;
  return out === 0 ? 0 : out;
}

/**
 * Manages interactive real-scale ghost placement in 3D space (R3.3a).
 * Preserves exact physical dimensions from AssetDefinitionData without ever auto-shrinking.
 */
export class AssetPlacementController {
  public readonly root: THREE.Group;

  private activeDefinition: AssetDefinitionData | null = null;
  private measurement: MeasurementConfig = createDefaultMeasurementConfig();
  private position: Vec3 = [0, 0, 0];
  private rotationYRad = 0;
  private disposed = false;

  private readonly ghostMaterial: THREE.MeshBasicMaterial;
  private readonly edgeMaterial: THREE.LineBasicMaterial;
  private readonly footprintMaterial: THREE.LineBasicMaterial;
  private dynamicGeometries: THREE.BufferGeometry[] = [];
  private listeners = new Set<(state: AssetPlacementState) => void>();

  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'gurat-asset-placement-ghost';
    this.root.visible = false;
    this.root.renderOrder = OVERLAY_RENDER_ORDER;

    this.ghostMaterial = new THREE.MeshBasicMaterial({
      color: 0x2563eb,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.edgeMaterial = new THREE.LineBasicMaterial({
      color: 0x1d4ed8,
      transparent: true,
      opacity: 0.85,
    });
    this.footprintMaterial = new THREE.LineBasicMaterial({
      color: 0x0ea5e9,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    });
  }

  public subscribe(listener: (state: AssetPlacementState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public start(
    def: AssetDefinitionData,
    measurement: MeasurementConfig = createDefaultMeasurementConfig(),
  ): AssetPlacementState {
    if (this.disposed) return this.getState();

    this.activeDefinition = {
      ...def,
      ...(def.positions ? { positions: [...def.positions] } : {}),
      ...(def.indices ? { indices: [...def.indices] } : {}),
    };
    this.measurement = {
      ...measurement,
      referenceOrigin: [
        measurement.referenceOrigin[0],
        measurement.referenceOrigin[1],
        measurement.referenceOrigin[2],
      ],
    };
    this.position = [0, 0, 0];
    this.rotationYRad = 0;

    this.rebuildGhost();
    const state = this.getState();
    this.emit(state);
    return state;
  }

  public updatePosition(pos: Vec3): AssetPlacementState {
    if (this.disposed || !this.activeDefinition || !isFiniteVec3(pos)) {
      return this.getState();
    }
    this.position = [pos[0], pos[1], pos[2]];
    this.root.position.set(pos[0], pos[1], pos[2]);
    const state = this.getState();
    this.emit(state);
    return state;
  }

  public rotateByDeg(deg: number): AssetPlacementState {
    if (this.disposed || !this.activeDefinition || !Number.isFinite(deg)) {
      return this.getState();
    }
    this.rotationYRad = normalizeRadians(this.rotationYRad + deg * DEG_TO_RAD);
    this.root.rotation.set(0, this.rotationYRad, 0);
    const state = this.getState();
    this.emit(state);
    return state;
  }

  public setRotationDeg(deg: number): AssetPlacementState {
    if (this.disposed || !this.activeDefinition || !Number.isFinite(deg)) {
      return this.getState();
    }
    this.rotationYRad = normalizeRadians(deg * DEG_TO_RAD);
    this.root.rotation.set(0, this.rotationYRad, 0);
    const state = this.getState();
    this.emit(state);
    return state;
  }

  public cancel(): void {
    if (this.disposed) return;
    this.activeDefinition = null;
    this.position = [0, 0, 0];
    this.rotationYRad = 0;
    this.clearGhostChildren();
    this.root.position.set(0, 0, 0);
    this.root.rotation.set(0, 0, 0);
    this.root.scale.set(1, 1, 1);
    this.root.visible = false;
    this.emit();
  }

  public getActiveDefinition(): AssetDefinitionData | null {
    return this.activeDefinition ? { ...this.activeDefinition } : null;
  }

  public getState(): AssetPlacementState {
    if (!this.activeDefinition) {
      return {
        active: false,
        definitionId: null,
        assetName: '',
        widthMeters: 0,
        depthMeters: 0,
        heightMeters: 0,
        position: [0, 0, 0],
        rotationYRad: 0,
      };
    }

    return {
      active: true,
      definitionId: this.activeDefinition.id,
      assetName: this.activeDefinition.name,
      widthMeters: this.activeDefinition.widthMeters,
      depthMeters: this.activeDefinition.depthMeters,
      heightMeters: this.activeDefinition.heightMeters,
      position: [this.position[0], this.position[1], this.position[2]],
      rotationYRad: this.rotationYRad,
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearGhostChildren();
    this.ghostMaterial.dispose();
    this.edgeMaterial.dispose();
    this.footprintMaterial.dispose();
    this.listeners.clear();
    this.activeDefinition = null;
    this.root.visible = false;
  }

  private clearGhostChildren(): void {
    for (const geo of this.dynamicGeometries) {
      geo.dispose();
    }
    this.dynamicGeometries = [];
    while (this.root.children.length > 0) {
      this.root.remove(this.root.children[this.root.children.length - 1]);
    }
  }

  private rebuildGhost(): void {
    this.clearGhostChildren();
    const def = this.activeDefinition;
    if (!def) {
      this.root.visible = false;
      return;
    }

    // Build exact real-scale geometry via AssetLibrary (never auto-shrunk)
    const assetGeo = buildAssetDefinitionGeometry(def, this.measurement);
    this.dynamicGeometries.push(assetGeo);

    const ghostMesh = new THREE.Mesh(assetGeo, this.ghostMaterial);
    ghostMesh.name = 'asset-ghost-mesh';
    ghostMesh.renderOrder = OVERLAY_RENDER_ORDER;
    this.root.add(ghostMesh);

    const edgesGeo = new THREE.EdgesGeometry(assetGeo, 25);
    this.dynamicGeometries.push(edgesGeo);
    const edges = new THREE.LineSegments(edgesGeo, this.edgeMaterial);
    edges.name = 'asset-ghost-edges';
    edges.renderOrder = OVERLAY_RENDER_ORDER + 1;
    this.root.add(edges);

    // Ground footprint outline sized directly from real physical width & depth
    const mPerUnit =
      this.measurement.calibrated && this.measurement.metersPerWorldUnit > 0
        ? this.measurement.metersPerWorldUnit
        : 1;
    const halfW = (def.widthMeters / mPerUnit) * 0.5;
    const halfD = (def.depthMeters / mPerUnit) * 0.5;

    const footprintPositions = new Float32Array([
      -halfW,
      FOOTPRINT_Y_OFFSET,
      -halfD,
      halfW,
      FOOTPRINT_Y_OFFSET,
      -halfD,
      halfW,
      FOOTPRINT_Y_OFFSET,
      halfD,
      -halfW,
      FOOTPRINT_Y_OFFSET,
      halfD,
    ]);
    const footprintGeo = new THREE.BufferGeometry();
    footprintGeo.setAttribute('position', new THREE.BufferAttribute(footprintPositions, 3));
    footprintGeo.computeBoundingBox();
    this.dynamicGeometries.push(footprintGeo);

    const footprintLoop = new THREE.LineLoop(footprintGeo, this.footprintMaterial);
    footprintLoop.name = 'asset-ground-footprint';
    footprintLoop.renderOrder = OVERLAY_RENDER_ORDER + 2;
    this.root.add(footprintLoop);

    this.root.position.set(this.position[0], this.position[1], this.position[2]);
    this.root.rotation.set(0, this.rotationYRad, 0);
    this.root.scale.set(1, 1, 1);
    this.root.visible = true;
  }

  private emit(snapshot?: AssetPlacementState): void {
    if (this.listeners.size === 0) return;
    const state = snapshot ?? this.getState();
    for (const listener of this.listeners) {
      listener(state);
    }
  }
}
