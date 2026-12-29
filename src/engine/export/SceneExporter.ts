import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { GroupData, StrokeData } from '../core/types';

export interface ImageExportOptions {
  format: 'png' | 'jpeg';
  scale: 1 | 2 | 4;
  transparentBackground: boolean;
  hideObjects?: THREE.Object3D[];
  maxWidth?: number;
}

const CUTOUT_ALPHA_TEST = 0.45;
const JPEG_QUALITY = 0.92;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 1;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function createExportMaterial(stroke: StrokeData): THREE.Material {
  const { color, mode } = stroke.material;
  const opacity = clamp01(stroke.material.opacity);
  const transparent = opacity < 0.999;

  if (mode === 'shadeless') {
    return new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      opacity,
      transparent,
      depthWrite: !transparent,
    });
  }

  if (mode === 'glow') {
    return new THREE.MeshStandardMaterial({
      color,
      emissive: new THREE.Color(color),
      emissiveIntensity: 1.5,
      roughness: 0.3,
      metalness: 0,
      side: THREE.DoubleSide,
      opacity,
      transparent,
      depthWrite: !transparent,
    });
  }

  if (mode === 'cutout') {
    return new THREE.MeshStandardMaterial({
      color,
      roughness: 0.78,
      metalness: 0,
      alphaTest: CUTOUT_ALPHA_TEST,
      side: THREE.DoubleSide,
      opacity,
      transparent,
      depthWrite: !transparent,
    });
  }

  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.72,
    metalness: 0.04,
    side: THREE.DoubleSide,
    opacity,
    transparent,
    depthWrite: !transparent,
  });
}

function hasExportableGeometry(geometry: THREE.BufferGeometry): boolean {
  const positionAttr = geometry.getAttribute('position');
  if (!positionAttr || positionAttr.count === 0) {
    return false;
  }
  if (geometry.index && geometry.index.count === 0) {
    return false;
  }
  if (geometry.drawRange.count === 0) {
    return false;
  }
  return true;
}

export async function exportSceneToGLB(
  strokes: StrokeData[],
  groups: GroupData[],
  getMesh: (id: string) => THREE.Mesh | undefined,
): Promise<ArrayBuffer> {
  const exportScene = new THREE.Scene();
  exportScene.name = 'GuratScene';

  const groupNodes = new Map<string, THREE.Group>();
  const visibleGroupIds = new Set<string>();
  for (const group of groups) {
    if (!group.visible) continue;
    visibleGroupIds.add(group.id);
    const node = new THREE.Group();
    node.name = group.name || group.id;
    groupNodes.set(group.id, node);
  }

  const tempGeometries: THREE.BufferGeometry[] = [];
  const tempMaterials: THREE.Material[] = [];

  for (const stroke of strokes) {
    if (!visibleGroupIds.has(stroke.groupId)) continue;
    const sourceMesh = getMesh(stroke.id);
    if (!sourceMesh || !hasExportableGeometry(sourceMesh.geometry)) continue;

    const groupNode = groupNodes.get(stroke.groupId);
    if (!groupNode) continue;

    // Clone geometry and attach clean PBR/Unlit material (no GLSL hooks or DataTextures)
    // so exported .glb files open reliably across Blender, Unity, and Three.js.
    const geometry = sourceMesh.geometry.clone();
    const material = createExportMaterial(stroke);
    tempGeometries.push(geometry);
    tempMaterials.push(material);

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = stroke.id;
    mesh.position.copy(sourceMesh.position);
    mesh.rotation.copy(sourceMesh.rotation);
    mesh.scale.copy(sourceMesh.scale);
    groupNode.add(mesh);
  }

  for (const node of groupNodes.values()) {
    if (node.children.length > 0) {
      exportScene.add(node);
    }
  }

  const exporter = new GLTFExporter();
  try {
    const result = await exporter.parseAsync(exportScene, {
      binary: true,
      onlyVisible: true,
      truncateDrawRange: true,
    });
    if (!(result instanceof ArrayBuffer)) {
      throw new Error('GLTFExporter did not return a binary ArrayBuffer.');
    }
    return result;
  } finally {
    for (const geo of tempGeometries) {
      geo.dispose();
    }
    for (const mat of tempMaterials) {
      mat.dispose();
    }
  }
}

export function exportCanvasToImage(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  opts: ImageExportOptions,
): string {
  const prevSize = new THREE.Vector2();
  renderer.getSize(prevSize);
  const prevPixelRatio = renderer.getPixelRatio();
  const prevBackground = scene.background;
  const prevClearColor = new THREE.Color();
  renderer.getClearColor(prevClearColor);
  const prevClearAlpha = renderer.getClearAlpha();

  const hideObjects = opts.hideObjects ?? [];
  const prevVisibilities = hideObjects.map((obj) => ({ obj, visible: obj.visible }));

  try {
    for (const obj of hideObjects) {
      obj.visible = false;
    }

    const useTransparency = opts.transparentBackground && opts.format === 'png';
    if (useTransparency) {
      scene.background = null;
      renderer.setClearColor(0x000000, 0);
    }

    const safeScale = opts.scale === 4 ? 4 : opts.scale === 2 ? 2 : 1;
    renderer.setPixelRatio(safeScale);
    if (prevSize.x > 0 && prevSize.y > 0) {
      renderer.setSize(prevSize.x, prevSize.y, false);
    }

    renderer.render(scene, camera);

    const mimeType = opts.format === 'jpeg' ? 'image/jpeg' : 'image/png';
    const quality = opts.format === 'jpeg' ? JPEG_QUALITY : undefined;
    const sourceCanvas = renderer.domElement;

    if (
      opts.maxWidth !== undefined &&
      Number.isFinite(opts.maxWidth) &&
      opts.maxWidth > 0 &&
      sourceCanvas.width > opts.maxWidth &&
      sourceCanvas.height > 0
    ) {
      const targetWidth = Math.max(1, Math.round(opts.maxWidth));
      const targetHeight = Math.max(
        1,
        Math.round(targetWidth * (sourceCanvas.height / sourceCanvas.width)),
      );
      const outCanvas = document.createElement('canvas');
      outCanvas.width = targetWidth;
      outCanvas.height = targetHeight;
      const ctx = outCanvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(sourceCanvas, 0, 0, targetWidth, targetHeight);
        return outCanvas.toDataURL(mimeType, quality);
      }
    }

    return sourceCanvas.toDataURL(mimeType, quality);
  } finally {
    for (const entry of prevVisibilities) {
      entry.obj.visible = entry.visible;
    }
    scene.background = prevBackground;
    renderer.setClearColor(prevClearColor, prevClearAlpha);
    renderer.setPixelRatio(prevPixelRatio);
    if (prevSize.x > 0 && prevSize.y > 0) {
      renderer.setSize(prevSize.x, prevSize.y, false);
      renderer.render(scene, camera);
    }
  }
}
