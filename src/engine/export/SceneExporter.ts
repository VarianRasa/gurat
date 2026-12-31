import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type {
  FillPolygonData,
  GroupData,
  StrokeData,
  StrokeMaterialConfig,
} from '../core/types';
import type { PostProcessingPipeline } from '../rendering/PostProcessingPipeline';

export interface ImageExportOptions {
  format: 'png' | 'jpeg';
  scale: 1 | 2 | 4;
  transparentBackground: boolean;
  hideObjects?: THREE.Object3D[];
  maxWidth?: number;
  postProcess?: PostProcessingPipeline;
}

export interface ExtraExportMesh {
  name: string;
  groupId: string;
  mesh: THREE.Mesh;
  material: StrokeMaterialConfig;
}

const CUTOUT_ALPHA_TEST = 0.45;
const JPEG_QUALITY = 0.92;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 1;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function createExportMaterial(
  materialConfig: StrokeMaterialConfig,
  sourceMaterial?: THREE.Material | THREE.Material[],
): THREE.Material {
  const { color, mode } = materialConfig;
  const opacity = clamp01(materialConfig.opacity);
  const singleSource = Array.isArray(sourceMaterial) ? sourceMaterial[0] : sourceMaterial;
  const sourceMap =
    singleSource &&
    'map' in singleSource &&
    singleSource.map instanceof THREE.Texture &&
    Boolean(singleSource.userData?.guratFillTextureUrl)
      ? singleSource.map
      : null;

  const isGlass = mode === 'glass';
  const effectiveOpacity = isGlass ? Math.min(opacity, 0.48) : opacity;
  const transparent = isGlass || effectiveOpacity < 0.999;
  const effectiveColor = sourceMap ? '#ffffff' : color;

  if (mode === 'shadeless') {
    return new THREE.MeshBasicMaterial({
      color: effectiveColor,
      ...(sourceMap ? { map: sourceMap } : {}),
      side: THREE.DoubleSide,
      opacity: effectiveOpacity,
      transparent,
      depthWrite: !transparent,
    });
  }

  if (mode === 'glow') {
    return new THREE.MeshStandardMaterial({
      color: effectiveColor,
      ...(sourceMap ? { map: sourceMap } : {}),
      emissive: new THREE.Color(color),
      emissiveIntensity: 1.5,
      roughness: 0.3,
      metalness: 0,
      side: THREE.DoubleSide,
      opacity: effectiveOpacity,
      transparent,
      depthWrite: !transparent,
    });
  }

  if (isGlass) {
    return new THREE.MeshStandardMaterial({
      color: effectiveColor,
      ...(sourceMap ? { map: sourceMap } : {}),
      roughness: 0.08,
      metalness: 0.14,
      side: THREE.DoubleSide,
      opacity: effectiveOpacity,
      transparent: true,
      depthWrite: false,
    });
  }

  if (mode === 'cutout') {
    return new THREE.MeshStandardMaterial({
      color: effectiveColor,
      ...(sourceMap ? { map: sourceMap } : {}),
      roughness: 0.78,
      metalness: 0,
      alphaTest: CUTOUT_ALPHA_TEST,
      side: THREE.DoubleSide,
      opacity: effectiveOpacity,
      transparent,
      depthWrite: !transparent,
    });
  }

  return new THREE.MeshStandardMaterial({
    color: effectiveColor,
    ...(sourceMap ? { map: sourceMap } : {}),
    roughness: 0.72,
    metalness: 0.04,
    side: THREE.DoubleSide,
    opacity: effectiveOpacity,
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

function isObjectEffectivelyVisible(obj: THREE.Object3D): boolean {
  let current: THREE.Object3D | null = obj;
  while (current !== null) {
    if (!current.visible) return false;
    current = current.parent;
  }
  return true;
}

function appendExportMesh(
  name: string,
  materialConfig: StrokeMaterialConfig,
  sourceMesh: THREE.Mesh,
  groupNode: THREE.Group,
  tempGeometries: THREE.BufferGeometry[],
  tempMaterials: THREE.Material[],
): void {
  // Clone geometry and attach clean PBR/Unlit material (preserving mapped fill image textures
  // when present, without GLSL hooks or procedural DataTextures) so .glb files open reliably.
  const geometry = sourceMesh.geometry.clone();
  const material = createExportMaterial(materialConfig, sourceMesh.material);
  tempGeometries.push(geometry);
  tempMaterials.push(material);

  sourceMesh.updateWorldMatrix(true, false);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  sourceMesh.matrixWorld.decompose(mesh.position, mesh.quaternion, mesh.scale);
  groupNode.add(mesh);
}

export async function exportSceneToGLB(
  strokes: StrokeData[],
  groups: GroupData[],
  getMesh: (id: string) => THREE.Mesh | undefined,
  fills?: FillPolygonData[],
  getFillMesh?: (id: string) => THREE.Mesh | undefined,
  extraMeshes?: ExtraExportMesh[],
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
    if (!sourceMesh || !isObjectEffectivelyVisible(sourceMesh)) continue;
    if (!hasExportableGeometry(sourceMesh.geometry)) continue;

    const groupNode = groupNodes.get(stroke.groupId);
    if (!groupNode) continue;
    appendExportMesh(
      stroke.id,
      stroke.material,
      sourceMesh,
      groupNode,
      tempGeometries,
      tempMaterials,
    );
  }

  if (fills && getFillMesh) {
    for (const fill of fills) {
      if (!visibleGroupIds.has(fill.groupId)) continue;
      const sourceMesh = getFillMesh(fill.id);
      if (!sourceMesh || !isObjectEffectivelyVisible(sourceMesh)) continue;
      if (!hasExportableGeometry(sourceMesh.geometry)) continue;

      const groupNode = groupNodes.get(fill.groupId);
      if (!groupNode) continue;
      appendExportMesh(
        fill.id,
        fill.material,
        sourceMesh,
        groupNode,
        tempGeometries,
        tempMaterials,
      );
    }
  }

  if (extraMeshes && extraMeshes.length > 0) {
    const knownGroupIds = new Set(groups.map((g) => g.id));
    let studioFallbackNode: THREE.Group | null = null;
    for (const extra of extraMeshes) {
      if (knownGroupIds.has(extra.groupId) && !visibleGroupIds.has(extra.groupId)) continue;
      if (!isObjectEffectivelyVisible(extra.mesh)) continue;
      if (!hasExportableGeometry(extra.mesh.geometry)) continue;

      let targetNode = groupNodes.get(extra.groupId);
      if (!targetNode) {
        if (!studioFallbackNode) {
          studioFallbackNode = new THREE.Group();
          studioFallbackNode.name = 'StudioObjects';
          exportScene.add(studioFallbackNode);
        }
        targetNode = studioFallbackNode;
      }
      appendExportMesh(
        extra.name,
        extra.material,
        extra.mesh,
        targetNode,
        tempGeometries,
        tempMaterials,
      );
    }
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
  camera: THREE.Camera,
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

    if (opts.postProcess) {
      if (prevSize.x > 0 && prevSize.y > 0) {
        opts.postProcess.resize(prevSize.x, prevSize.y, safeScale);
      }
      opts.postProcess.render(scene, camera, {
        skipPaperGrain: useTransparency,
      });
    } else {
      renderer.render(scene, camera);
    }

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
      if (opts.postProcess) {
        opts.postProcess.resize(prevSize.x, prevSize.y, prevPixelRatio);
        opts.postProcess.render(scene, camera);
      } else {
        renderer.render(scene, camera);
      }
    }
  }
}
