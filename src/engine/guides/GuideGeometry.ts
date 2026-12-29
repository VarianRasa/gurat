import * as THREE from 'three';
import type { PrimitiveKind, Vec3 } from '../core/types';

const DEFAULT_DEPTH_SPAN = 6;
const DEFAULT_VIEW_DIR: Vec3 = [0, 0, 1];
const DEDUP_EPSILON_SQ = 1e-10;
const MIN_VEC_LEN_SQ = 1e-10;

function isFiniteVec3Tuple(v: Vec3): boolean {
  return Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
}

function getSafeViewDirection(viewDirection: Vec3): THREE.Vector3 {
  const dir = new THREE.Vector3(viewDirection[0], viewDirection[1], viewDirection[2]);
  if (!Number.isFinite(dir.x) || !Number.isFinite(dir.y) || !Number.isFinite(dir.z)) {
    return new THREE.Vector3(...DEFAULT_VIEW_DIR);
  }
  if (dir.lengthSq() < MIN_VEC_LEN_SQ) {
    return new THREE.Vector3(...DEFAULT_VIEW_DIR);
  }
  return dir.normalize();
}

function perpendicularTo(dir: THREE.Vector3): THREE.Vector3 {
  const ref = Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  return ref.cross(dir).normalize();
}

function deduplicateCurvePoints(curvePoints: Vec3[]): THREE.Vector3[] {
  const unique: THREE.Vector3[] = [];
  for (const raw of curvePoints) {
    if (!isFiniteVec3Tuple(raw)) continue;
    const pt = new THREE.Vector3(raw[0], raw[1], raw[2]);
    if (unique.length === 0 || pt.distanceToSquared(unique[unique.length - 1]) > DEDUP_EPSILON_SQ) {
      unique.push(pt);
    }
  }
  return unique;
}

function sampleCurve(points: THREE.Vector3[], viewDir: THREE.Vector3): THREE.Vector3[] {
  if (points.length === 0) {
    const side = perpendicularTo(viewDir);
    return [side.clone().negate(), side.clone()];
  }
  if (points.length === 1) {
    const side = perpendicularTo(viewDir);
    return [points[0].clone().sub(side), points[0].clone().add(side)];
  }
  if (points.length === 2) {
    const segments = 8;
    const samples: THREE.Vector3[] = [];
    for (let i = 0; i <= segments; i++) {
      samples.push(new THREE.Vector3().lerpVectors(points[0], points[1], i / segments));
    }
    return samples;
  }
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal', 0.5);
  const segments = Math.min(160, Math.max(24, (points.length - 1) * 8));
  return curve.getPoints(segments);
}

/**
 * Extrudes a 3D curve along `viewDirection` centered on the curve to build a
 * curved sheet guide with guaranteed finite unit normals even on degenerate input.
 */
export function buildExtrudedGuideGeometry(
  curvePoints: Vec3[],
  viewDirection: Vec3,
  depthSpan = DEFAULT_DEPTH_SPAN,
): THREE.BufferGeometry {
  const span =
    Number.isFinite(depthSpan) && depthSpan > 0 ? Math.max(1e-3, depthSpan) : DEFAULT_DEPTH_SPAN;
  const dir = getSafeViewDirection(viewDirection);
  const uniquePoints = deduplicateCurvePoints(curvePoints);
  const curveSamples = sampleCurve(uniquePoints, dir);

  const uCount = curveSamples.length;
  const uSegments = uCount - 1;
  const vSegments = 8;
  const vCount = vSegments + 1;

  // Compute cumulative arc length for unstretched UVs.
  const arcLengths = new Float32Array(uCount);
  let totalLength = 0;
  for (let i = 1; i < uCount; i++) {
    totalLength += curveSamples[i].distanceTo(curveSamples[i - 1]);
    arcLengths[i] = totalLength;
  }

  // Compute tangents and find the first valid normal (T x dir) so leading
  // degenerate segments inherit a consistent sheet orientation.
  const tangents: THREE.Vector3[] = new Array(uCount);
  const fallbackPerp = perpendicularTo(dir);
  let initialNormal: THREE.Vector3 | null = null;
  const crossTemp = new THREE.Vector3();

  for (let i = 0; i < uCount; i++) {
    const prev = curveSamples[Math.max(0, i - 1)];
    const next = curveSamples[Math.min(uSegments, i + 1)];
    const tangent = new THREE.Vector3().subVectors(next, prev);
    tangents[i] = tangent;
    if (initialNormal === null) {
      crossTemp.crossVectors(tangent, dir);
      if (crossTemp.lengthSq() > MIN_VEC_LEN_SQ && Number.isFinite(crossTemp.x)) {
        initialNormal = crossTemp.clone().normalize();
      }
    }
  }

  let lastValidNormal = initialNormal ?? fallbackPerp;
  const vertexCount = uCount * vCount;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices: number[] = [];

  for (let i = 0; i < uCount; i++) {
    crossTemp.crossVectors(tangents[i], dir);
    if (
      crossTemp.lengthSq() > MIN_VEC_LEN_SQ &&
      Number.isFinite(crossTemp.x) &&
      Number.isFinite(crossTemp.y) &&
      Number.isFinite(crossTemp.z)
    ) {
      lastValidNormal = crossTemp.clone().normalize();
    }

    const base = curveSamples[i];
    const u = totalLength > 1e-6 ? arcLengths[i] / totalLength : i / uSegments;

    for (let j = 0; j < vCount; j++) {
      const v = j / vSegments;
      const offset = (v - 0.5) * span;
      const vertIdx = i * vCount + j;
      const pIdx = vertIdx * 3;
      const uvIdx = vertIdx * 2;

      positions[pIdx] = base.x + dir.x * offset;
      positions[pIdx + 1] = base.y + dir.y * offset;
      positions[pIdx + 2] = base.z + dir.z * offset;

      normals[pIdx] = lastValidNormal.x;
      normals[pIdx + 1] = lastValidNormal.y;
      normals[pIdx + 2] = lastValidNormal.z;

      uvs[uvIdx] = u;
      uvs[uvIdx + 1] = v;
    }
  }

  // Winding (i00, i10, i01) produces geometric face normal matching +T x dir.
  for (let i = 0; i < uSegments; i++) {
    for (let j = 0; j < vSegments; j++) {
      const i00 = i * vCount + j;
      const i10 = (i + 1) * vCount + j;
      const i01 = i * vCount + (j + 1);
      const i11 = (i + 1) * vCount + (j + 1);

      indices.push(i00, i10, i01);
      indices.push(i10, i11, i01);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Builds clean BVH-ready geometry for each primitive 3D Guide kind.
 * Sphere uses unit radius (1.0) to serve as the canonical bounded guide primitive.
 */
export function buildPrimitiveGuideGeometry(kind: PrimitiveKind): THREE.BufferGeometry {
  let geometry: THREE.BufferGeometry;
  switch (kind) {
    case 'plane':
      geometry = new THREE.PlaneGeometry(4, 4, 8, 8);
      break;
    case 'sphere':
      geometry = new THREE.SphereGeometry(1, 48, 32);
      break;
    case 'cylinder':
      geometry = new THREE.CylinderGeometry(1, 1, 2.5, 48, 12);
      break;
    case 'cube':
      geometry = new THREE.BoxGeometry(2, 2, 2, 4, 4, 4);
      break;
    case 'cone':
      geometry = new THREE.ConeGeometry(1, 2.5, 48, 12);
      break;
    case 'torus':
      geometry = new THREE.TorusGeometry(1.2, 0.45, 32, 64);
      break;
    default: {
      const exhaustive: never = kind;
      throw new Error(`Unsupported primitive guide kind: ${String(exhaustive)}`);
    }
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

const GUIDE_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
varying vec3 vLocalPos;
varying vec3 vLocalNormal;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vUv = uv;
  vLocalPos = position;
  vLocalNormal = normal;
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const GUIDE_FRAGMENT_SHADER = /* glsl */ `
uniform float uActive;
uniform vec3 uColor;
uniform float uOpacity;

varying vec2 vUv;
varying vec3 vLocalPos;
varying vec3 vLocalNormal;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

float gridLine(vec2 coord, float scale, float lineWidth) {
  vec2 scaled = coord * scale;
  vec2 grid = abs(fract(scaled - 0.5) - 0.5);
  vec2 deriv = max(fwidth(scaled), vec2(1e-4));
  vec2 line = grid / (deriv * lineWidth);
  return 1.0 - min(min(line.x, line.y), 1.0);
}

void main() {
  vec3 blend = abs(normalize(vLocalNormal));
  blend = pow(blend, vec3(4.0));
  blend /= max(blend.x + blend.y + blend.z, 1e-4);

  float minorX = gridLine(vLocalPos.yz, 2.0, 1.15);
  float minorY = gridLine(vLocalPos.xz, 2.0, 1.15);
  float minorZ = gridLine(vLocalPos.xy, 2.0, 1.15);
  float minorGrid = minorX * blend.x + minorY * blend.y + minorZ * blend.z;

  float majorX = gridLine(vLocalPos.yz, 0.5, 1.5);
  float majorY = gridLine(vLocalPos.xz, 0.5, 1.5);
  float majorZ = gridLine(vLocalPos.xy, 0.5, 1.5);
  float majorGrid = majorX * blend.x + majorY * blend.y + majorZ * blend.z;

  vec2 uvEdgeDist = min(vUv, 1.0 - vUv);
  float uvBorder = 1.0 - smoothstep(0.0, 0.02, min(uvEdgeDist.x, uvEdgeDist.y));

  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float fresnel = pow(1.0 - abs(dot(normalize(vWorldNormal), viewDir)), 2.5);

  float pattern = clamp(majorGrid * 0.85 + minorGrid * 0.35 + uvBorder * 0.55 * uActive, 0.0, 1.0);
  float baseFill = mix(0.22, 0.32, uActive);
  float rimBoost = fresnel * mix(0.15, 0.45, uActive);
  float alpha = clamp((baseFill + pattern * 0.85 + rimBoost) * uOpacity, 0.0, 0.92);

  vec3 finalColor = mix(uColor, uColor * 1.2 + vec3(0.08), pattern * 0.5 + fresnel * 0.25);
  gl_FragColor = vec4(finalColor, alpha);
}
`;

export function sanitizeGeometryNormals(
  geometry: THREE.BufferGeometry,
  fallback: Vec3 = [0, 1, 0],
): void {
  const posAttr = geometry.getAttribute('position');
  if (!posAttr || posAttr.count === 0) return;
  let normalAttr = geometry.getAttribute('normal');
  if (!normalAttr || normalAttr.count !== posAttr.count) {
    geometry.computeVertexNormals();
    normalAttr = geometry.getAttribute('normal');
  }
  if (!normalAttr) return;

  let needsUpdate = false;
  for (let i = 0; i < normalAttr.count; i++) {
    const nx = normalAttr.getX(i);
    const ny = normalAttr.getY(i);
    const nz = normalAttr.getZ(i);
    const lenSq = nx * nx + ny * ny + nz * nz;
    if (!Number.isFinite(lenSq) || lenSq < MIN_VEC_LEN_SQ) {
      normalAttr.setXYZ(i, fallback[0], fallback[1], fallback[2]);
      needsUpdate = true;
    } else if (Math.abs(lenSq - 1) > 1e-3) {
      const inv = 1 / Math.sqrt(lenSq);
      normalAttr.setXYZ(i, nx * inv, ny * inv, nz * inv);
      needsUpdate = true;
    }
  }
  if (needsUpdate) {
    normalAttr.needsUpdate = true;
  }
}

export function createGuideOverlayMaterial(isActive: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uActive: { value: isActive ? 1 : 0 },
      uColor: { value: new THREE.Color(isActive ? '#3b82f6' : '#64748b') },
      uOpacity: { value: isActive ? 0.28 : 0.12 },
    },
    vertexShader: GUIDE_VERTEX_SHADER,
    fragmentShader: GUIDE_FRAGMENT_SHADER,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
}
