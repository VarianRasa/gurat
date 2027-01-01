import * as THREE from 'three';
import type { CameraProjection, CameraState, Vec3 } from './types';

export type ViewPreset = 'home' | 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';
export type CameraQuaternion = [number, number, number, number];

export const SENSOR_HEIGHT_MM = 24;

const MIN_POLAR = 0.04;
const MAX_POLAR = Math.PI - 0.04;
const MIN_DISTANCE = 0.5;
const MAX_DISTANCE = 200;
const MIN_FOV = 10;
const MAX_FOV = 110;
const MIN_FOCAL_LENGTH_MM = 18;
const MAX_FOCAL_LENGTH_MM = 120;
const MIN_NEAR = 0.015;
const MAX_NEAR = 0.1;
const NEAR_DISTANCE_FACTOR = 0.008;
const NEAR_EPS = 1e-4;
const ORBIT_SENSITIVITY = 0.0065;
const ZOOM_SENSITIVITY = 0.002;
const DEFAULT_PAN_SCALE = 0.0018;
const DAMPING_LAMBDA = 18;
const MAX_DT_SEC = 0.1;
const SNAP_EPS = 1e-5;
const MAX_ZOOM_EXPONENT = 20;

const HOME_TARGET: Vec3 = [0, 0, 0];
const HOME_AZIMUTH = Math.PI / 4;
const HOME_POLAR = Math.PI / 3;
const HOME_DISTANCE = 10;
const HOME_FOV = 37.8493;

const _worldUp = new THREE.Vector3(0, 1, 0);
const _offset = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _homeMatrix = new THREE.Matrix4();
const _homeQuat = new THREE.Quaternion();
const _homeEye = new THREE.Vector3();
const _homeOrigin = new THREE.Vector3(0, 0, 0);

export function getHomeCameraQuaternion(): CameraQuaternion {
  const sinPolar = Math.sin(HOME_POLAR);
  _homeEye.set(
    HOME_DISTANCE * sinPolar * Math.sin(HOME_AZIMUTH),
    HOME_DISTANCE * Math.cos(HOME_POLAR),
    HOME_DISTANCE * sinPolar * Math.cos(HOME_AZIMUTH),
  );
  _homeMatrix.lookAt(_homeEye, _homeOrigin, _worldUp);
  _homeQuat.setFromRotationMatrix(_homeMatrix);
  return [_homeQuat.x, _homeQuat.y, _homeQuat.z, _homeQuat.w];
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function computeNearPlane(distance: number): number {
  return clamp(distance * NEAR_DISTANCE_FACTOR, MIN_NEAR, MAX_NEAR);
}

export function fovToFocalLengthMm(fovDeg: number): number {
  const safeFov = clamp(finiteOr(fovDeg, HOME_FOV), 1, 179);
  const fovRad = THREE.MathUtils.degToRad(safeFov);
  return (SENSOR_HEIGHT_MM * 0.5) / Math.tan(fovRad * 0.5);
}

export function focalLengthMmToFov(focalLengthMm: number): number {
  if (!Number.isFinite(focalLengthMm) || focalLengthMm <= 0) {
    return HOME_FOV;
  }
  return 2 * Math.atan((SENSOR_HEIGHT_MM * 0.5) / focalLengthMm) * (180 / Math.PI);
}

function computeSphericalOffset(azimuth: number, polar: number, distance: number, target: THREE.Vector3): THREE.Vector3 {
  const sinPolar = Math.sin(polar);
  return target.set(
    distance * sinPolar * Math.sin(azimuth),
    distance * Math.cos(polar),
    distance * sinPolar * Math.cos(azimuth),
  );
}

export class CameraRig {
  readonly perspectiveCamera: THREE.PerspectiveCamera;
  readonly orthographicCamera: THREE.OrthographicCamera;

  private projection: CameraProjection = 'perspective';
  private viewportAspect = 16 / 9;

  private readonly desiredTarget = new THREE.Vector3(...HOME_TARGET);
  private desiredAzimuth = HOME_AZIMUTH;
  private desiredPolar = HOME_POLAR;
  private desiredDistance = HOME_DISTANCE;
  private desiredFov = HOME_FOV;

  private readonly currentTarget = new THREE.Vector3(...HOME_TARGET);
  private currentAzimuth = HOME_AZIMUTH;
  private currentPolar = HOME_POLAR;
  private currentDistance = HOME_DISTANCE;

  private viewportHeight = 0;
  private returnView?: { camera: CameraState; projection: CameraProjection };
  private planeOrientation?: THREE.Quaternion;

  get hasPlaneFocus(): boolean {
    return !!this.returnView;
  }

  focusPlane(group: THREE.Object3D, width: number, height: number): void {
    group.updateWorldMatrix(true, false);
    const scale = group.getWorldScale(new THREE.Vector3());
    const span = Math.max(width * Math.abs(scale.x) / this.viewportAspect, height * Math.abs(scale.y));
    if (!Number.isFinite(span) || span <= 0) return;
    const orientation = group.getWorldQuaternion(new THREE.Quaternion()).normalize();
    const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(orientation);
    this.returnView ??= { camera: this.getState(), projection: this.projection };
    this.projection = 'orthographic';
    this.setState({
      target: group.getWorldPosition(new THREE.Vector3()).toArray(),
      azimuth: Math.atan2(normal.x, normal.z),
      polar: Math.acos(clamp(normal.y, -1, 1)),
      distance: (span * 0.55) / Math.tan(THREE.MathUtils.degToRad(this.desiredFov / 2)),
      fov: this.desiredFov,
    });
    this.planeOrientation = orientation;
    this.syncCamera();
  }

  exitPlaneFocus(): void {
    if (!this.returnView) return;
    this.projection = this.returnView.projection;
    this.setState(this.returnView.camera);
    this.returnView = undefined;
  }

  constructor(aspect = 16 / 9) {
    const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
    this.viewportAspect = safeAspect;
    const initialNear = computeNearPlane(HOME_DISTANCE);
    this.perspectiveCamera = new THREE.PerspectiveCamera(HOME_FOV, safeAspect, initialNear, 500);
    this.orthographicCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, initialNear, 500);
    this.syncCamera();
  }

  get camera(): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    return this.projection === 'orthographic' ? this.orthographicCamera : this.perspectiveCamera;
  }

  getProjection(): CameraProjection {
    return this.projection;
  }

  setProjection(mode: CameraProjection): void {
    if (mode !== 'perspective' && mode !== 'orthographic') return;
    if (mode !== this.projection) this.planeOrientation = undefined;
    this.projection = mode;
    this.syncCamera();
  }

  toggleProjection(): CameraProjection {
    const next: CameraProjection = this.projection === 'orthographic' ? 'perspective' : 'orthographic';
    this.setProjection(next);
    return next;
  }

  orbit(dx: number, dy: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    if (dx || dy) this.planeOrientation = undefined;
    this.desiredAzimuth -= dx * ORBIT_SENSITIVITY;
    this.desiredPolar = clamp(this.desiredPolar - dy * ORBIT_SENSITIVITY, MIN_POLAR, MAX_POLAR);
  }

  pan(dx: number, dy: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;

    computeSphericalOffset(this.desiredAzimuth, this.desiredPolar, this.desiredDistance, _offset);
    _forward.copy(_offset).negate();
    if (_forward.lengthSq() < 1e-12) {
      _forward.set(0, 0, -1);
    } else {
      _forward.normalize();
    }

    _right.crossVectors(_forward, _worldUp);
    if (_right.lengthSq() < 1e-12) {
      _right.set(1, 0, 0);
    } else {
      _right.normalize();
    }
    _up.crossVectors(_right, _forward).normalize();
    if (this.planeOrientation) {
      _right.set(1, 0, 0).applyQuaternion(this.planeOrientation);
      _up.set(0, 1, 0).applyQuaternion(this.planeOrientation);
    }

    const worldPerPixel =
      this.viewportHeight > 0
        ? (2 * this.desiredDistance * Math.tan(THREE.MathUtils.degToRad(this.desiredFov * 0.5))) /
          this.viewportHeight
        : this.desiredDistance * DEFAULT_PAN_SCALE;

    this.desiredTarget.addScaledVector(_right, -dx * worldPerPixel);
    this.desiredTarget.addScaledVector(_up, dy * worldPerPixel);
  }

  zoom(delta: number): void {
    if (!Number.isFinite(delta) || delta === 0) return;
    const exponent = clamp(delta * ZOOM_SENSITIVITY, -MAX_ZOOM_EXPONENT, MAX_ZOOM_EXPONENT);
    this.desiredDistance = clamp(this.desiredDistance * Math.exp(exponent), MIN_DISTANCE, MAX_DISTANCE);
  }

  snapToView(preset: ViewPreset): void {
    this.planeOrientation = undefined;
    switch (preset) {
      case 'home':
        this.desiredTarget.set(...HOME_TARGET);
        this.desiredAzimuth = HOME_AZIMUTH;
        this.desiredPolar = HOME_POLAR;
        this.desiredDistance = HOME_DISTANCE;
        break;
      case 'front':
        this.desiredAzimuth = 0;
        this.desiredPolar = Math.PI / 2;
        break;
      case 'back':
        this.desiredAzimuth = Math.PI;
        this.desiredPolar = Math.PI / 2;
        break;
      case 'right':
        this.desiredAzimuth = Math.PI / 2;
        this.desiredPolar = Math.PI / 2;
        break;
      case 'left':
        this.desiredAzimuth = -Math.PI / 2;
        this.desiredPolar = Math.PI / 2;
        break;
      case 'top':
        this.desiredAzimuth = 0;
        this.desiredPolar = MIN_POLAR;
        break;
      case 'bottom':
        this.desiredAzimuth = 0;
        this.desiredPolar = MAX_POLAR;
        break;
    }

    this.snapCurrentToDesired();
  }

  resize(width: number, height: number): void {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      return;
    }
    this.viewportHeight = height;
    this.viewportAspect = width / height;
    this.perspectiveCamera.aspect = this.viewportAspect;
    this.perspectiveCamera.updateProjectionMatrix();
    this.syncOrthographicFrustum();
  }

  update(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) {
      return;
    }
    const clampedDt = Math.min(dt, MAX_DT_SEC);
    const alpha = 1 - Math.exp(-DAMPING_LAMBDA * clampedDt);

    this.currentTarget.lerp(this.desiredTarget, alpha);
    this.currentAzimuth += (this.desiredAzimuth - this.currentAzimuth) * alpha;
    this.currentPolar = clamp(
      this.currentPolar + (this.desiredPolar - this.currentPolar) * alpha,
      MIN_POLAR,
      MAX_POLAR,
    );
    this.currentDistance = clamp(
      this.currentDistance + (this.desiredDistance - this.currentDistance) * alpha,
      MIN_DISTANCE,
      MAX_DISTANCE,
    );

    if (this.currentTarget.distanceToSquared(this.desiredTarget) < SNAP_EPS * SNAP_EPS) {
      this.currentTarget.copy(this.desiredTarget);
    }
    if (Math.abs(this.currentAzimuth - this.desiredAzimuth) < SNAP_EPS) {
      this.currentAzimuth = this.desiredAzimuth;
    }
    if (Math.abs(this.currentPolar - this.desiredPolar) < SNAP_EPS) {
      this.currentPolar = this.desiredPolar;
    }
    if (Math.abs(this.currentDistance - this.desiredDistance) < SNAP_EPS) {
      this.currentDistance = this.desiredDistance;
    }

    this.syncCamera();
  }

  getTarget(): THREE.Vector3 {
    return this.desiredTarget.clone();
  }

  getOrientationQuaternion(): CameraQuaternion {
    const q = this.camera.quaternion;
    return [q.x, q.y, q.z, q.w];
  }

  getFocalLengthMm(): number {
    return fovToFocalLengthMm(this.desiredFov);
  }

  setFocalLengthMm(mm: number): void {
    if (!Number.isFinite(mm)) return;
    const clampedMm = clamp(mm, MIN_FOCAL_LENGTH_MM, MAX_FOCAL_LENGTH_MM);
    const nextFov = clamp(focalLengthMmToFov(clampedMm), MIN_FOV, MAX_FOV);
    if (nextFov !== this.desiredFov) {
      this.desiredFov = nextFov;
      this.perspectiveCamera.fov = nextFov;
      this.perspectiveCamera.updateProjectionMatrix();
      this.syncOrthographicFrustum();
    }
  }

  getPixelsPerWorldUnit(): number {
    const vh = this.viewportHeight > 0 ? this.viewportHeight : 800;
    if (this.projection === 'orthographic') {
      const worldH = Math.abs(this.orthographicCamera.top - this.orthographicCamera.bottom);
      return worldH > 1e-4 ? vh / worldH : 130;
    }
    const fovRad = THREE.MathUtils.degToRad(this.perspectiveCamera.fov || HOME_FOV);
    const worldH = 2 * Math.max(0.1, this.currentDistance) * Math.tan(fovRad * 0.5);
    return worldH > 1e-4 ? vh / worldH : 130;
  }

  getState(): CameraState {
    return {
      target: [this.desiredTarget.x, this.desiredTarget.y, this.desiredTarget.z],
      azimuth: this.desiredAzimuth,
      polar: this.desiredPolar,
      distance: this.desiredDistance,
      fov: this.desiredFov,
    };
  }

  setState(state: CameraState): void {
    this.planeOrientation = undefined;
    this.desiredTarget.set(
      finiteOr(state.target[0], HOME_TARGET[0]),
      finiteOr(state.target[1], HOME_TARGET[1]),
      finiteOr(state.target[2], HOME_TARGET[2]),
    );
    this.desiredAzimuth = finiteOr(state.azimuth, HOME_AZIMUTH);
    this.desiredPolar = clamp(finiteOr(state.polar, HOME_POLAR), MIN_POLAR, MAX_POLAR);
    this.desiredDistance = clamp(finiteOr(state.distance, HOME_DISTANCE), MIN_DISTANCE, MAX_DISTANCE);

    const nextFov = clamp(finiteOr(state.fov, HOME_FOV), MIN_FOV, MAX_FOV);
    if (nextFov !== this.desiredFov) {
      this.desiredFov = nextFov;
      this.perspectiveCamera.fov = nextFov;
      this.perspectiveCamera.updateProjectionMatrix();
    }

    this.snapCurrentToDesired();
  }

  private snapCurrentToDesired(): void {
    this.currentTarget.copy(this.desiredTarget);
    this.currentAzimuth = this.desiredAzimuth;
    this.currentPolar = this.desiredPolar;
    this.currentDistance = this.desiredDistance;
    this.syncCamera();
  }

  private syncOrthographicFrustum(): void {
    const halfHeight = this.currentDistance * Math.tan(THREE.MathUtils.degToRad(this.desiredFov * 0.5));
    const halfWidth = halfHeight * this.viewportAspect;
    this.orthographicCamera.left = -halfWidth;
    this.orthographicCamera.right = halfWidth;
    this.orthographicCamera.top = halfHeight;
    this.orthographicCamera.bottom = -halfHeight;
    this.orthographicCamera.near = this.perspectiveCamera.near;
    this.orthographicCamera.far = this.perspectiveCamera.far;
    this.orthographicCamera.zoom = 1;
    this.orthographicCamera.updateProjectionMatrix();
  }

  private syncCamera(): void {
    const nextNear = computeNearPlane(this.currentDistance);
    if (Math.abs(this.perspectiveCamera.near - nextNear) > NEAR_EPS) {
      this.perspectiveCamera.near = nextNear;
      this.perspectiveCamera.updateProjectionMatrix();
    }
    this.syncOrthographicFrustum();
    computeSphericalOffset(this.currentAzimuth, this.currentPolar, this.currentDistance, _offset);

    this.perspectiveCamera.position.copy(this.currentTarget).add(_offset);
    this.perspectiveCamera.lookAt(this.currentTarget);
    this.perspectiveCamera.updateMatrixWorld();

    this.orthographicCamera.position.copy(this.perspectiveCamera.position);
    this.orthographicCamera.quaternion.copy(this.perspectiveCamera.quaternion);
    if (this.planeOrientation) {
      this.orthographicCamera.quaternion.copy(this.planeOrientation);
      this.orthographicCamera.position.set(0, 0, this.currentDistance)
        .applyQuaternion(this.planeOrientation).add(this.currentTarget);
    }
    this.orthographicCamera.updateMatrixWorld();
  }
}
