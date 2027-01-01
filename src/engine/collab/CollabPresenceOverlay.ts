import * as THREE from 'three';
import type {
  CollabPeerPresence,
  CollabProjectedBadge,
  CollabRole,
} from './CollabProtocol';

interface PeerCursorVisual {
  peerId: string;
  displayName: string;
  role: CollabRole;
  colorHex: string;
  isDrawing: boolean;
  group: THREE.Group;
  markerGroup: THREE.Group;
  haloMesh: THREE.Mesh;
  haloMaterial: THREE.MeshBasicMaterial;
  dotMesh: THREE.Mesh;
  dotMaterial: THREE.MeshBasicMaterial;
  dropLine: THREE.Line;
  dropLineGeometry: THREE.BufferGeometry;
  dropLineMaterial: THREE.LineBasicMaterial;
  currentPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  currentScale: number;
}

const DEFAULT_CURSOR_COLOR = '#38bdf8';
const DEFAULT_SMOOTHING_RATE = 22;
const IDLE_MARKER_SCALE = 1.0;
const DRAWING_MARKER_SCALE = 1.32;
const MAX_DT_SEC = 0.25;

/**
 * Renders smooth 3D collaborator cursors (camera-facing halo ring, inner sphere dot,
 * and subtle vertical drop-line to ground y=0) and projects floating 2D badge positions.
 */
export class CollabPresenceOverlay {
  readonly root: THREE.Group;

  private readonly haloGeometry: THREE.RingGeometry;
  private readonly dotGeometry: THREE.SphereGeometry;
  private readonly entries = new Map<string, PeerCursorVisual>();
  private readonly tmpProjected = new THREE.Vector3();
  private readonly smoothingRate: number;
  private disposed = false;

  constructor(smoothingRate = DEFAULT_SMOOTHING_RATE) {
    this.smoothingRate =
      Number.isFinite(smoothingRate) && smoothingRate > 0
        ? smoothingRate
        : DEFAULT_SMOOTHING_RATE;
    this.root = new THREE.Group();
    this.root.name = 'gurat-collab-presence';

    this.haloGeometry = new THREE.RingGeometry(0.105, 0.16, 28);
    this.dotGeometry = new THREE.SphereGeometry(0.06, 16, 12);
  }

  setPeers(peers: readonly CollabPeerPresence[]): void {
    if (this.disposed) return;

    const activeIds = new Set<string>();

    for (const peer of peers) {
      if (!peer.cursor) {
        continue;
      }

      activeIds.add(peer.peerId);
      const colorHex = peer.cursor.color || peer.color || DEFAULT_CURSOR_COLOR;
      const [px, py, pz] = peer.cursor.position;

      const existing = this.entries.get(peer.peerId);
      if (existing) {
        existing.displayName = peer.displayName;
        existing.role = peer.role;
        existing.isDrawing = peer.cursor.isDrawing;
        existing.targetPos.set(px, py, pz);

        if (existing.colorHex !== colorHex) {
          existing.colorHex = colorHex;
          existing.haloMaterial.color.set(colorHex);
          existing.dotMaterial.color.set(colorHex);
          existing.dropLineMaterial.color.set(colorHex);
        }
      } else {
        const entry = this.createEntry(peer, colorHex, px, py, pz);
        this.entries.set(peer.peerId, entry);
        this.root.add(entry.group);
      }
    }

    for (const [peerId, entry] of this.entries) {
      if (!activeIds.has(peerId)) {
        this.disposeEntry(entry);
        this.entries.delete(peerId);
      }
    }
  }

  /**
   * O(1) fast-path update for a single peer's 3D cursor without rebuilding the full peer list.
   */
  updatePeerCursor(peer: CollabPeerPresence): void {
    if (this.disposed || !peer.cursor) return;
    const colorHex = peer.cursor.color || peer.color || DEFAULT_CURSOR_COLOR;
    const [px, py, pz] = peer.cursor.position;

    const existing = this.entries.get(peer.peerId);
    if (existing) {
      existing.displayName = peer.displayName;
      existing.role = peer.role;
      existing.isDrawing = peer.cursor.isDrawing;
      existing.targetPos.set(px, py, pz);
      if (existing.colorHex !== colorHex) {
        existing.colorHex = colorHex;
        existing.haloMaterial.color.set(colorHex);
        existing.dotMaterial.color.set(colorHex);
        existing.dropLineMaterial.color.set(colorHex);
      }
    } else {
      const entry = this.createEntry(peer, colorHex, px, py, pz);
      this.entries.set(peer.peerId, entry);
      this.root.add(entry.group);
    }
  }

  update(
    dtSec: number,
    camera: THREE.Camera,
    viewportW: number,
    viewportH: number,
  ): CollabProjectedBadge[] {
    if (this.disposed || this.entries.size === 0) {
      return [];
    }

    camera.updateMatrixWorld();

    const clampedDt = Math.max(0, Math.min(MAX_DT_SEC, Number.isFinite(dtSec) ? dtSec : 0));
    const lerpAlpha = clampedDt > 0 ? 1 - Math.exp(-this.smoothingRate * clampedDt) : 0;
    const badges: CollabProjectedBadge[] = [];

    for (const entry of this.entries.values()) {
      if (lerpAlpha > 0) {
        entry.currentPos.lerp(entry.targetPos, lerpAlpha);
      }

      const targetScale = entry.isDrawing ? DRAWING_MARKER_SCALE : IDLE_MARKER_SCALE;
      if (lerpAlpha > 0) {
        entry.currentScale += (targetScale - entry.currentScale) * lerpAlpha;
      } else {
        entry.currentScale = targetScale;
      }

      entry.group.position.copy(entry.currentPos);
      entry.markerGroup.scale.setScalar(entry.currentScale);
      entry.haloMesh.quaternion.copy(camera.quaternion);
      this.updateDropLine(entry);

      this.tmpProjected.copy(entry.currentPos).project(camera);
      const inBounds =
        this.tmpProjected.z >= -1 &&
        this.tmpProjected.z <= 1 &&
        this.tmpProjected.x >= -1 &&
        this.tmpProjected.x <= 1 &&
        this.tmpProjected.y >= -1 &&
        this.tmpProjected.y <= 1;

      const x = (this.tmpProjected.x * 0.5 + 0.5) * viewportW;
      const y = (-this.tmpProjected.y * 0.5 + 0.5) * viewportH;
      const visible =
        inBounds &&
        viewportW > 0 &&
        viewportH > 0 &&
        Number.isFinite(x) &&
        Number.isFinite(y);

      badges.push({
        peerId: entry.peerId,
        displayName: entry.displayName,
        color: entry.colorHex,
        role: entry.role,
        x,
        y,
        visible,
        isDrawing: entry.isDrawing,
      });
    }

    return badges;
  }

  getRenderedPeerCount(): number {
    return this.entries.size;
  }

  clear(): void {
    for (const entry of this.entries.values()) {
      this.disposeEntry(entry);
    }
    this.entries.clear();
  }

  dispose(): void {
    if (this.disposed) return;
    this.clear();
    this.haloGeometry.dispose();
    this.dotGeometry.dispose();
    this.disposed = true;
  }

  private createEntry(
    peer: CollabPeerPresence,
    colorHex: string,
    px: number,
    py: number,
    pz: number,
  ): PeerCursorVisual {
    const group = new THREE.Group();
    group.name = `collab-peer-${peer.peerId}`;
    group.position.set(px, py, pz);

    const markerGroup = new THREE.Group();
    markerGroup.name = 'collab-peer-marker';

    const haloMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex),
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
      depthWrite: false,
    });
    const haloMesh = new THREE.Mesh(this.haloGeometry, haloMaterial);
    haloMesh.renderOrder = 20;

    const dotMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex),
      transparent: true,
      opacity: 0.98,
      depthTest: false,
      depthWrite: false,
    });
    const dotMesh = new THREE.Mesh(this.dotGeometry, dotMaterial);
    dotMesh.renderOrder = 21;

    markerGroup.add(haloMesh);
    markerGroup.add(dotMesh);

    const dropLinePositions = new Float32Array([0, 0, 0, 0, -py, 0]);
    const dropLineGeometry = new THREE.BufferGeometry();
    dropLineGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(dropLinePositions, 3),
    );
    const dropLineMaterial = new THREE.LineBasicMaterial({
      color: new THREE.Color(colorHex),
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });
    const dropLine = new THREE.Line(dropLineGeometry, dropLineMaterial);
    dropLine.renderOrder = 19;
    dropLine.visible = Math.abs(py) >= 0.002;

    const initialScale = peer.cursor?.isDrawing ? DRAWING_MARKER_SCALE : IDLE_MARKER_SCALE;
    markerGroup.scale.setScalar(initialScale);

    group.add(markerGroup);
    group.add(dropLine);

    return {
      peerId: peer.peerId,
      displayName: peer.displayName,
      role: peer.role,
      colorHex,
      isDrawing: Boolean(peer.cursor?.isDrawing),
      group,
      markerGroup,
      haloMesh,
      haloMaterial,
      dotMesh,
      dotMaterial,
      dropLine,
      dropLineGeometry,
      dropLineMaterial,
      currentPos: new THREE.Vector3(px, py, pz),
      targetPos: new THREE.Vector3(px, py, pz),
      currentScale: initialScale,
    };
  }

  private updateDropLine(entry: PeerCursorVisual): void {
    const posAttr = entry.dropLineGeometry.getAttribute('position') as THREE.BufferAttribute;
    posAttr.setXYZ(1, 0, -entry.currentPos.y, 0);
    posAttr.needsUpdate = true;
    entry.dropLine.visible = Math.abs(entry.currentPos.y) >= 0.002;
  }

  private disposeEntry(entry: PeerCursorVisual): void {
    this.root.remove(entry.group);
    entry.haloMaterial.dispose();
    entry.dotMaterial.dispose();
    entry.dropLineGeometry.dispose();
    entry.dropLineMaterial.dispose();
  }
}
