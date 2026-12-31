import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { sanitizeGeometryNormals } from './GuideGeometry';

export interface LoadedReferenceMesh {
  name: string;
  positions: number[];
  indices: number[];
}

export const SAFE_REFERENCE_IMAGE_DATA_URL = /^data:image\/(png|jpe?g|webp);base64,/i;
export const MAX_REFERENCE_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_REFERENCE_MODEL_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_REFERENCE_MODEL_TRIANGLES = 150_000;
export const SUPPORTED_3D_MODEL_EXTENSIONS = ['.glb', '.gltf', '.obj', '.stl'] as const;

const TARGET_BOUND_SIZE = 3.0;
const ALLOWED_IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);
const IMAGE_EXT_PATTERN = /\.(png|jpe?g|webp)$/i;
const MODEL_EXT_PATTERN = /\.(glb|gltf|obj|stl)$/i;

export function isSupportedReferenceModelFile(file: Pick<File, 'name' | 'type'>): boolean {
  const name = file.name.trim().toLowerCase();
  if (MODEL_EXT_PATTERN.test(name)) return true;
  const mime = file.type.trim().toLowerCase();
  return (
    mime === 'model/gltf-binary' ||
    mime === 'model/gltf+json' ||
    mime === 'model/stl' ||
    mime === 'application/sla' ||
    mime === 'model/obj'
  );
}

export function isSupportedReferenceImageFile(file: Pick<File, 'name' | 'type'>): boolean {
  const mime = file.type.trim().toLowerCase();
  if (mime !== '') return ALLOWED_IMAGE_MIME.has(mime);
  return IMAGE_EXT_PATTERN.test(file.name.trim());
}

export function looksLikeObjText(text: string): boolean {
  if (typeof text !== 'string' || text.length < 12 || text.length > MAX_REFERENCE_MODEL_BYTES) {
    return false;
  }
  const hasVertex = /(?:^|\r?\n)\s*v\s+-?\d/m.test(text);
  const hasFace = /(?:^|\r?\n)\s*f\s+-?\d/m.test(text);
  return hasVertex && hasFace;
}

function stripFileExtension(filename: string): string {
  const trimmed = filename.trim();
  const dot = trimmed.lastIndexOf('.');
  return dot > 0 ? trimmed.slice(0, dot) : trimmed || 'Reference';
}

function assertTriangleBudget(triangleCount: number, label: string): void {
  if (triangleCount > MAX_REFERENCE_MODEL_TRIANGLES) {
    throw new Error(
      `3D model "${label}" has ${triangleCount.toLocaleString()} triangles (max ${MAX_REFERENCE_MODEL_TRIANGLES.toLocaleString()}). Decimate the mesh before importing as a guide.`,
    );
  }
}

function appendGeometryTriangles(
  geo: THREE.BufferGeometry,
  worldMatrix: THREE.Matrix4,
  positions: number[],
  indices: number[],
  label: string,
): void {
  const posAttr = geo?.getAttribute('position');
  if (!posAttr || posAttr.count < 3) return;

  const tempVec = new THREE.Vector3();
  const vertexOffset = positions.length / 3;
  const flipWinding = worldMatrix.determinant() < 0;

  for (let i = 0; i < posAttr.count; i++) {
    tempVec.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
    tempVec.applyMatrix4(worldMatrix);
    if (
      !Number.isFinite(tempVec.x) ||
      !Number.isFinite(tempVec.y) ||
      !Number.isFinite(tempVec.z)
    ) {
      positions.push(0, 0, 0);
    } else {
      positions.push(tempVec.x, tempVec.y, tempVec.z);
    }
  }

  const indexAttr = geo.getIndex();
  if (indexAttr && indexAttr.count >= 3) {
    const triCount = Math.floor(indexAttr.count / 3);
    assertTriangleBudget(indices.length / 3 + triCount, label);
    for (let t = 0; t < triCount; t++) {
      const a = vertexOffset + indexAttr.getX(t * 3);
      const b = vertexOffset + indexAttr.getX(t * 3 + 1);
      const c = vertexOffset + indexAttr.getX(t * 3 + 2);
      if (flipWinding) {
        indices.push(a, c, b);
      } else {
        indices.push(a, b, c);
      }
    }
  } else {
    const triCount = Math.floor(posAttr.count / 3);
    assertTriangleBudget(indices.length / 3 + triCount, label);
    for (let t = 0; t < triCount; t++) {
      const a = vertexOffset + t * 3;
      const b = vertexOffset + t * 3 + 1;
      const c = vertexOffset + t * 3 + 2;
      if (flipWinding) {
        indices.push(a, c, b);
      } else {
        indices.push(a, b, c);
      }
    }
  }
}

function checkGltfExternalBuffers(buffer: ArrayBuffer, fileName: string): void {
  const bytes = new Uint8Array(buffer);
  // Binary GLB starts with ASCII "glTF" (0x67 0x6C 0x54 0x46)
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x67 &&
    bytes[1] === 0x6c &&
    bytes[2] === 0x54 &&
    bytes[3] === 0x46
  ) {
    const view = new DataView(buffer);
    const declaredLen = view.getUint32(8, true);
    if (declaredLen < 20 || declaredLen > bytes.length + 16) {
      throw new Error(`GLB file "${fileName}" appears truncated or corrupt.`);
    }
    return;
  }

  // Otherwise treat as JSON .gltf text and check for external .bin references
  if (fileName.toLowerCase().endsWith('.gltf')) {
    const text = new TextDecoder().decode(bytes);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`GLTF file "${fileName}" is not valid JSON.`);
    }
    if (typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { buffers?: unknown }).buffers)) {
      const buffers = (parsed as { buffers: Array<{ uri?: unknown }> }).buffers;
      for (const b of buffers) {
        if (typeof b?.uri === 'string' && !b.uri.startsWith('data:')) {
          throw new Error(
            `GLTF file "${fileName}" references an external file ("${b.uri}"). Export as a self-contained .glb or embedded .gltf instead.`,
          );
        }
      }
    }
  }
}

function normalizePositionsToCube(positions: number[], targetSize = TARGET_BOUND_SIZE): number[] {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const maxDim = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
  if (!Number.isFinite(maxDim) || maxDim < 1e-8) {
    throw new Error('3D model bounds are degenerate or empty.');
  }

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const scale = targetSize / maxDim;

  const out = new Array<number>(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    out[i] = (positions[i] - cx) * scale;
    out[i + 1] = (positions[i + 1] - cy) * scale;
    out[i + 2] = (positions[i + 2] - cz) * scale;
  }
  return out;
}

/**
 * Reads a PNG/JPG/WebP File into a data URL and measures its natural aspect ratio.
 */
export function loadReferenceImageFile(
  file: File,
): Promise<{ name: string; dataUrl: string; aspect: number }> {
  if (file.size === 0) {
    return Promise.reject(new Error(`Image file "${file.name}" is empty.`));
  }
  if (file.size > MAX_REFERENCE_IMAGE_BYTES) {
    return Promise.reject(
      new Error(`Image file "${file.name}" exceeds the 15 MB limit.`),
    );
  }
  const normalizedType = file.type.trim().toLowerCase();
  if (normalizedType !== '') {
    if (!ALLOWED_IMAGE_MIME.has(normalizedType)) {
      return Promise.reject(
        new Error(
          `Unsupported reference image format: "${file.name}" (${normalizedType}). Use PNG, JPG, or WebP.`,
        ),
      );
    }
  } else if (!IMAGE_EXT_PATTERN.test(file.name)) {
    return Promise.reject(
      new Error(`Unsupported reference image format: "${file.name}". Use PNG, JPG, or WebP.`),
    );
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => {
      reject(new Error(`Failed to read image file "${file.name}".`));
    };
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) {
        reject(new Error(`Image file "${file.name}" produced empty data.`));
        return;
      }
      if (!SAFE_REFERENCE_IMAGE_DATA_URL.test(dataUrl)) {
        reject(
          new Error(
            `Unsupported reference image data for "${file.name}". Use a base64 PNG, JPG, or WebP image.`,
          ),
        );
        return;
      }
      const img = new Image();
      img.onerror = () => {
        reject(new Error(`Failed to decode image "${file.name}".`));
      };
      img.onload = () => {
        if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
          reject(new Error(`Image "${file.name}" has invalid dimensions.`));
          return;
        }
        resolve({
          name: stripFileExtension(file.name),
          dataUrl,
          aspect: img.naturalWidth / img.naturalHeight,
        });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Parses OBJ text (supporting `v`, `f` triangles/quads/n-gons, slash indices, and negative indices)
 * and normalizes the mesh to fit within a 3.0-unit cube centered at the origin.
 */
export function parseObjToReferenceMesh(
  objText: string,
  name = 'Imported Mesh',
): LoadedReferenceMesh {
  if (typeof objText !== 'string' || objText.trim().length === 0) {
    throw new Error('OBJ file is empty.');
  }

  const rawVertices: Array<[number, number, number]> = [];
  const rawIndices: number[] = [];
  const lines = objText.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const directive = parts[0];

    if (directive === 'v' && parts.length >= 4) {
      const x = Number.parseFloat(parts[1]);
      const y = Number.parseFloat(parts[2]);
      const z = Number.parseFloat(parts[3]);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        rawVertices.push([x, y, z]);
      }
      continue;
    }

    if (directive === 'f' && parts.length >= 4) {
      const faceVerts: number[] = [];
      for (let i = 1; i < parts.length; i++) {
        const indexToken = parts[i].split('/')[0];
        const parsed = Number.parseInt(indexToken, 10);
        if (!Number.isInteger(parsed) || parsed === 0) continue;
        const resolved = parsed > 0 ? parsed - 1 : rawVertices.length + parsed;
        if (resolved >= 0 && resolved < rawVertices.length) {
          faceVerts.push(resolved);
        }
      }
      // Fan-triangulate triangles, quads, and convex n-gons.
      const addedTris = Math.max(0, faceVerts.length - 2);
      assertTriangleBudget(rawIndices.length / 3 + addedTris, name);
      for (let i = 1; i < faceVerts.length - 1; i++) {
        rawIndices.push(faceVerts[0], faceVerts[i], faceVerts[i + 1]);
      }
    }
  }

  if (rawVertices.length === 0 || rawIndices.length < 3) {
    throw new Error('OBJ file contains no valid triangles.');
  }

  // Compact unreferenced vertices to keep persisted .gurat payloads lean.
  const remap = new Map<number, number>();
  const positions: number[] = [];
  const indices: number[] = [];

  for (const origIdx of rawIndices) {
    let mapped = remap.get(origIdx);
    if (mapped === undefined) {
      const [x, y, z] = rawVertices[origIdx];
      mapped = positions.length / 3;
      positions.push(x, y, z);
      remap.set(origIdx, mapped);
    }
    indices.push(mapped);
  }

  return {
    name,
    positions: normalizePositionsToCube(positions, TARGET_BOUND_SIZE),
    indices,
  };
}

/**
 * Loads an `.obj`, `.glb`, `.gltf`, or `.stl` file into a normalized reference mesh centered at origin.
 */
export async function loadReferenceModelFile(file: File): Promise<LoadedReferenceMesh> {
  if (file.size === 0) {
    throw new Error(`3D model file "${file.name}" is empty.`);
  }
  if (file.size > MAX_REFERENCE_MODEL_BYTES) {
    throw new Error(
      `3D model file "${file.name}" is ${(file.size / (1024 * 1024)).toFixed(1)} MB (max 25 MB).`,
    );
  }

  const lowerName = file.name.toLowerCase();
  const baseName = stripFileExtension(file.name);

  if (lowerName.endsWith('.obj')) {
    const text = await file.text();
    return parseObjToReferenceMesh(text, baseName);
  }

  if (lowerName.endsWith('.stl')) {
    const buffer = await file.arrayBuffer();
    if (buffer.byteLength === 0) {
      throw new Error(`STL model file "${file.name}" is empty.`);
    }
    const loader = new STLLoader();
    let geo: THREE.BufferGeometry;
    try {
      geo = loader.parse(buffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Failed to parse STL "${file.name}": ${msg}`);
    }
    try {
      const positions: number[] = [];
      const indices: number[] = [];
      appendGeometryTriangles(geo, new THREE.Matrix4(), positions, indices, file.name);
      if (positions.length < 9 || indices.length < 3) {
        throw new Error(`STL model "${file.name}" contains no valid mesh triangles.`);
      }
      return {
        name: baseName,
        positions: normalizePositionsToCube(positions, TARGET_BOUND_SIZE),
        indices,
      };
    } finally {
      geo.dispose();
    }
  }

  if (lowerName.endsWith('.glb') || lowerName.endsWith('.gltf')) {
    const buffer = await file.arrayBuffer();
    if (buffer.byteLength === 0) {
      throw new Error(`3D model file "${file.name}" is empty.`);
    }
    checkGltfExternalBuffers(buffer, file.name);
    const loader = new GLTFLoader();
    return new Promise<LoadedReferenceMesh>((resolve, reject) => {
      loader.parse(
        buffer,
        '',
        (gltf) => {
          try {
            gltf.scene.updateMatrixWorld(true);
            const positions: number[] = [];
            const indices: number[] = [];
            const instanceMatrix = new THREE.Matrix4();
            const combinedMatrix = new THREE.Matrix4();

            gltf.scene.traverse((obj) => {
              if (obj instanceof THREE.InstancedMesh) {
                const count = Math.max(0, obj.count);
                for (let idx = 0; idx < count; idx++) {
                  obj.getMatrixAt(idx, instanceMatrix);
                  combinedMatrix.multiplyMatrices(obj.matrixWorld, instanceMatrix);
                  appendGeometryTriangles(obj.geometry, combinedMatrix, positions, indices, file.name);
                }
                return;
              }
              if (obj instanceof THREE.Mesh) {
                appendGeometryTriangles(obj.geometry, obj.matrixWorld, positions, indices, file.name);
              }
            });

            if (positions.length < 9 || indices.length < 3) {
              reject(new Error(`3D model "${file.name}" contains no valid mesh triangles.`));
              return;
            }

            resolve({
              name: baseName,
              positions: normalizePositionsToCube(positions, TARGET_BOUND_SIZE),
              indices,
            });
          } catch (err) {
            reject(err instanceof Error ? err : new Error(`Failed to process model "${file.name}".`));
          }
        },
        (err) => {
          const msg = err instanceof Error ? err.message : String(err);
          reject(new Error(`Failed to parse model "${file.name}": ${msg}`));
        },
      );
    });
  }

  throw new Error(
    `Unsupported 3D model format: "${file.name}". Use GLB, GLTF, OBJ, or STL.`,
  );
}

/**
 * Reconstructs a BVH-ready Three.js BufferGeometry from normalized flat positions and optional indices.
 */
export function buildImportedMeshGeometry(
  positions: readonly number[],
  indices?: readonly number[],
): THREE.BufferGeometry {
  if (positions.length < 9 || positions.length % 3 !== 0) {
    return new THREE.BufferGeometry();
  }
  const vertexCount = positions.length / 3;
  const posArray = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i++) {
    posArray[i] = Number.isFinite(positions[i]) ? positions[i] : 0;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(posArray, 3));

  if (indices !== undefined) {
    if (indices.length < 3 || indices.length % 3 !== 0) {
      geometry.dispose();
      return new THREE.BufferGeometry();
    }
    const validIndices: number[] = [];
    for (let i = 0; i < indices.length; i++) {
      const idx = indices[i];
      if (!Number.isInteger(idx) || idx < 0 || idx >= vertexCount) {
        geometry.dispose();
        return new THREE.BufferGeometry();
      }
      validIndices.push(idx);
    }
    geometry.setIndex(validIndices);
  } else if (vertexCount % 3 !== 0) {
    geometry.dispose();
    return new THREE.BufferGeometry();
  }

  // Generate planar UVs from bounding box so shader-based guide overlays sample cleanly.
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const sizeX = Math.max(1e-6, box.max.x - box.min.x);
  const sizeY = Math.max(1e-6, box.max.y - box.min.y);
  const uvArray = new Float32Array(vertexCount * 2);
  for (let i = 0; i < vertexCount; i++) {
    uvArray[i * 2] = (posArray[i * 3] - box.min.x) / sizeX;
    uvArray[i * 2 + 1] = (posArray[i * 3 + 1] - box.min.y) / sizeY;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvArray, 2));

  geometry.computeVertexNormals();
  sanitizeGeometryNormals(geometry, [0, 1, 0]);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
