import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { SurfaceTextureId } from '../core/types';
import { isValidSurfaceTextureId } from '../stage/StageManager';

export interface PostProcessConfig {
  bloomEnabled: boolean;
  bloomStrength: number;
  paperGrainEnabled: boolean;
  paperGrainIntensity: number;
  surfaceTexture: SurfaceTextureId;
  dofEnabled: boolean;
  dofFocus: number;
  dofAperture: number;
  pixelateEnabled: boolean;
  pixelateSize: number;
}

const DEFAULT_CONFIG: PostProcessConfig = {
  bloomEnabled: false,
  bloomStrength: 0.65,
  paperGrainEnabled: false,
  paperGrainIntensity: 0.18,
  surfaceTexture: 'smooth',
  dofEnabled: false,
  dofFocus: 10,
  dofAperture: 0.002,
  pixelateEnabled: false,
  pixelateSize: 4,
};

const SURFACE_TEXTURE_TO_INDEX: Record<SurfaceTextureId, number> = {
  smooth: 0,
  watercolor: 1,
  sketchbook: 2,
  'canvas-weave': 3,
  blueprint: 4,
  'dot-grid': 5,
};

const MAX_BLOOM_STRENGTH = 3;
const BLOOM_RADIUS = 0.55;
const MIN_DOF_FOCUS = 0.5;
const MAX_DOF_FOCUS = 40;
const MIN_DOF_APERTURE = 0;
const MAX_DOF_APERTURE = 0.05;
const MIN_PIXELATE_SIZE = 2;
const MAX_PIXELATE_SIZE = 16;

const BLOOM_COMPOSITE_SHADER = {
  name: 'GuratBloomCompositeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tBloom: { value: null as THREE.Texture | null },
  },
  vertexShader: /* glsl */ `
varying vec2 vUv;

void main() {
	vUv = uv;
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`,
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tBloom;
varying vec2 vUv;

vec3 guratLinearToSrgb( vec3 v ) {
	vec3 safe = max( v, vec3( 0.0 ) );
	return mix( pow( safe, vec3( 0.41666 ) ) * 1.055 - vec3( 0.055 ), safe * 12.92, vec3( lessThanEqual( safe, vec3( 0.0031308 ) ) ) );
}

vec3 guratSrgbToLinear( vec3 v ) {
	vec3 safe = max( v, vec3( 0.0 ) );
	return mix( pow( safe * 0.9478672986 + vec3( 0.0521327014 ), vec3( 2.4 ) ), safe * 0.0773993808, vec3( lessThanEqual( safe, vec3( 0.04045 ) ) ) );
}

void main() {
	vec4 baseSrgb = texture2D( tDiffuse, vUv );
	vec3 bloomLinear = max( texture2D( tBloom, vUv ).rgb, vec3( 0.0 ) );
	if ( dot( bloomLinear, vec3( 1.0 ) ) <= 1e-6 ) {
		if ( baseSrgb.a >= 0.999 ) {
			gl_FragColor = baseSrgb;
		} else {
			float outAlpha = clamp( baseSrgb.a, 0.0, 1.0 );
			gl_FragColor = vec4( min( clamp( baseSrgb.rgb, 0.0, 1.0 ), vec3( outAlpha ) ), outAlpha );
		}
		return;
	}
	vec3 baseLinear = guratSrgbToLinear( baseSrgb.rgb );
	vec3 combinedSrgb = clamp( guratLinearToSrgb( baseLinear + bloomLinear ), 0.0, 1.0 );
	if ( baseSrgb.a >= 0.999 ) {
		gl_FragColor = vec4( combinedSrgb, baseSrgb.a );
	} else {
		vec3 bloomSrgb = clamp( guratLinearToSrgb( bloomLinear ), 0.0, 1.0 );
		float bloomAlpha = max( bloomSrgb.r, max( bloomSrgb.g, bloomSrgb.b ) );
		float outAlpha = clamp( max( baseSrgb.a, bloomAlpha ), 0.0, 1.0 );
		vec3 outRgb = min( combinedSrgb, vec3( outAlpha ) );
		gl_FragColor = vec4( outRgb, outAlpha );
	}
}
`,
};

const DOF_SHADER = {
  name: 'GuratDofShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uDofFocus: { value: DEFAULT_CONFIG.dofFocus },
    uDofAperture: { value: DEFAULT_CONFIG.dofAperture },
    uNear: { value: 0.1 },
    uFar: { value: 1000 },
    uIsOrthographic: { value: 0 },
  },
  vertexShader: /* glsl */ `
varying vec2 vUv;

void main() {
	vUv = uv;
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`,
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform vec2 uResolution;
uniform float uDofFocus;
uniform float uDofAperture;
uniform float uNear;
uniform float uFar;
uniform float uIsOrthographic;
varying vec2 vUv;

float guratLinearizeDepth( float rawDepth ) {
	float d = clamp( rawDepth, 0.0, 1.0 );
	if ( uIsOrthographic > 0.5 ) {
		return mix( uNear, uFar, d );
	}
	float denom = max( uFar - d * ( uFar - uNear ), 1e-6 );
	return ( uNear * uFar ) / denom;
}

void main() {
	vec4 center = textureLod( tDiffuse, vUv, 0.0 );
	if ( uDofAperture <= 1e-6 ) {
		gl_FragColor = center;
		return;
	}

	vec2 res = max( uResolution, vec2( 1.0 ) );
	float minDim = min( res.x, res.y );
	float maxRadiusPx = minDim * 0.028;

	float centerDepth = guratLinearizeDepth( textureLod( tDepth, vUv, 0.0 ).x );
	float cocPx = clamp( abs( centerDepth - uDofFocus ) * uDofAperture * minDim, 0.0, maxRadiusPx );
	if ( cocPx < 0.5 ) {
		gl_FragColor = center;
		return;
	}

	vec2 radiusUv = vec2( cocPx ) / res;
	const float GOLDEN_ANGLE = 2.39996323;
	const int SAMPLE_COUNT = 12;

	vec4 accum = center;
	float totalWeight = 1.0;

	for ( int i = 0; i < SAMPLE_COUNT; i ++ ) {
		float fi = float( i ) + 0.5;
		float r = sqrt( fi / float( SAMPLE_COUNT ) );
		float theta = fi * GOLDEN_ANGLE;
		vec2 offset = vec2( cos( theta ), sin( theta ) ) * r * radiusUv;
		vec2 sampleUv = clamp( vUv + offset, vec2( 0.0 ), vec2( 1.0 ) );
		vec4 sampleColor = textureLod( tDiffuse, sampleUv, 0.0 );
		float sampleDepth = guratLinearizeDepth( textureLod( tDepth, sampleUv, 0.0 ).x );
		float sampleCocPx = abs( sampleDepth - uDofFocus ) * uDofAperture * minDim;
		float weight = sampleDepth >= centerDepth
			? smoothstep( 0.0, cocPx, sampleCocPx + 0.5 ) * 0.75 + 0.25
			: smoothstep( 0.0, cocPx, sampleCocPx + 1.0 );
		accum += sampleColor * weight;
		totalWeight += weight;
	}

	vec4 blurred = accum / totalWeight;
	float outAlpha = clamp( blurred.a, 0.0, 1.0 );
	gl_FragColor = vec4( min( clamp( blurred.rgb, 0.0, 1.0 ), vec3( outAlpha ) ), outAlpha );
}
`,
};

const PIXELATE_SHADER = {
  name: 'GuratPixelateShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uPixelSize: { value: DEFAULT_CONFIG.pixelateSize },
  },
  vertexShader: /* glsl */ `
varying vec2 vUv;

void main() {
	vUv = uv;
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`,
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uResolution;
uniform float uPixelSize;
varying vec2 vUv;

void main() {
	vec2 res = max( uResolution, vec2( 1.0 ) );
	float pixelSize = clamp( floor( uPixelSize + 0.5 ), 2.0, 16.0 );
	vec2 cellUv = ( floor( vUv * res / pixelSize ) * pixelSize + 0.5 * pixelSize ) / res;
	vec4 sampled = texture2D( tDiffuse, clamp( cellUv, vec2( 0.0 ), vec2( 1.0 ) ) );
	float outAlpha = clamp( sampled.a, 0.0, 1.0 );
	gl_FragColor = vec4( min( clamp( sampled.rgb, 0.0, 1.0 ), vec3( outAlpha ) ), outAlpha );
}
`,
};

const PAPER_GRAIN_SHADER = {
  name: 'GuratPaperGrainShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uIntensity: { value: DEFAULT_CONFIG.paperGrainIntensity },
    uTextureType: { value: 0 },
  },
  vertexShader: /* glsl */ `
varying vec2 vUv;

void main() {
	vUv = uv;
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`,
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uResolution;
uniform float uIntensity;
uniform float uTextureType;
varying vec2 vUv;

float guratGrainHash( vec2 p ) {
	vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
	p3 += dot( p3, p3.yzx + 33.33 );
	return fract( ( p3.x + p3.y ) * p3.z );
}

float guratValueNoise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	vec2 u = f * f * ( 3.0 - 2.0 * f );
	float a = guratGrainHash( i );
	float b = guratGrainHash( i + vec2( 1.0, 0.0 ) );
	float c = guratGrainHash( i + vec2( 0.0, 1.0 ) );
	float d = guratGrainHash( i + vec2( 1.0, 1.0 ) );
	return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}

void main() {
	vec4 base = texture2D( tDiffuse, vUv );
	float intensity = clamp( uIntensity, 0.0, 1.0 );
	if ( intensity <= 0.0 || base.a <= 1e-4 ) {
		gl_FragColor = base;
		return;
	}

	vec2 px = vUv * max( uResolution, vec2( 1.0 ) );
	vec3 srgbBase = base.rgb / base.a;
	float luma = dot( srgbBase, vec3( 0.2126, 0.7152, 0.0722 ) );

	if ( uTextureType >= 0.5 && uTextureType < 1.5 ) {
		float lowTooth = guratValueNoise( px * 0.045 ) - 0.5;
		float midTooth = guratValueNoise( px * 0.12 ) - 0.5;
		float fineTooth = guratValueNoise( px * 0.31 ) - 0.5;
		float cotton = lowTooth * 0.5 + midTooth * 0.32 + fineTooth * 0.18;
		float delta = cotton * intensity * 0.16;
		vec3 outRgb = clamp( base.rgb + delta * base.a, vec3( 0.0 ), vec3( base.a ) );
		gl_FragColor = vec4( outRgb, base.a );
		return;
	}

	if ( uTextureType >= 2.5 && uTextureType < 3.5 ) {
		float warp = sin( px.x * 0.78539816 );
		float weft = sin( px.y * 0.78539816 );
		float checker = step( 0.0, sin( px.x * 0.39269908 ) * sin( px.y * 0.39269908 ) );
		float weave = mix( warp, weft, checker );
		float threadNoise = guratValueNoise( px * 0.18 ) - 0.5;
		float fine = guratGrainHash( floor( px ) ) - 0.5;
		float linen = weave * 0.42 + threadNoise * 0.28 + fine * 0.12;
		float delta = linen * intensity * 0.12;
		vec3 outRgb = clamp( base.rgb + delta * base.a, vec3( 0.0 ), vec3( base.a ) );
		gl_FragColor = vec4( outRgb, base.a );
		return;
	}

	if ( uTextureType >= 3.5 && uTextureType < 4.5 ) {
		float minorModX = mod( px.x, 24.0 );
		float minorModY = mod( px.y, 24.0 );
		float majorModX = mod( px.x, 120.0 );
		float majorModY = mod( px.y, 120.0 );
		float minorDist = min( min( minorModX, 24.0 - minorModX ), min( minorModY, 24.0 - minorModY ) );
		float majorDist = min( min( majorModX, 120.0 - majorModX ), min( majorModY, 120.0 - majorModY ) );
		float minorLine = 1.0 - smoothstep( 0.35, 1.15, minorDist );
		float majorLine = 1.0 - smoothstep( 0.55, 1.45, majorDist );
		float gridMask = clamp( minorLine * 0.45 + majorLine * 0.9, 0.0, 1.0 );
		vec3 lineColor = luma > 0.5 ? vec3( 0.16, 0.34, 0.58 ) : vec3( 0.62, 0.80, 1.0 );
		float tooth = ( guratValueNoise( px * 0.16 ) - 0.5 ) * 0.03 * intensity;
		float lineAlpha = gridMask * intensity * 0.52 * base.a;
		vec3 outRgb = mix( base.rgb, lineColor * base.a, lineAlpha );
		outRgb = clamp( outRgb + tooth * base.a, vec3( 0.0 ), vec3( base.a ) );
		gl_FragColor = vec4( outRgb, base.a );
		return;
	}

	if ( uTextureType >= 4.5 ) {
		vec2 cell = mod( px, 28.0 ) - 14.0;
		float dotDist = length( cell );
		float dotMask = 1.0 - smoothstep( 1.05, 1.65, dotDist );
		vec3 dotColor = luma > 0.5 ? vec3( 0.28, 0.34, 0.42 ) : vec3( 0.78, 0.85, 0.94 );
		float tooth = ( guratValueNoise( px * 0.2 ) - 0.5 ) * 0.025 * intensity;
		float dotAlpha = dotMask * intensity * 0.58 * base.a;
		vec3 outRgb = mix( base.rgb, dotColor * base.a, dotAlpha );
		outRgb = clamp( outRgb + tooth * base.a, vec3( 0.0 ), vec3( base.a ) );
		gl_FragColor = vec4( outRgb, base.a );
		return;
	}

	float fine = guratGrainHash( floor( px ) ) - 0.5;
	float fiberX = guratValueNoise( vec2( px.x * 0.14, px.y * 0.65 ) ) - 0.5;
	float fiberY = guratValueNoise( vec2( px.x * 0.65, px.y * 0.14 ) ) - 0.5;
	float tooth = guratValueNoise( px * 0.22 ) - 0.5;
	float laid = uTextureType >= 1.5 ? sin( px.y * 0.52 ) * 0.12 : 0.0;
	float paper = fine * 0.35 + tooth * 0.35 + ( fiberX + fiberY ) * 0.15 + laid;
	float delta = paper * intensity * 0.14;
	vec3 grained = clamp( base.rgb + delta * base.a, vec3( 0.0 ), vec3( base.a ) );
	gl_FragColor = vec4( grained, base.a );
}
`,
};

function sanitizeDimension(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return Math.max(1, Math.round(fallback));
  }
  return Math.max(1, Math.round(value));
}

function sanitizeDpr(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return fallback > 0 ? fallback : 1;
  }
  return value;
}

function clampBloomStrength(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(MAX_BLOOM_STRENGTH, value));
}

function clamp01(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, value));
}

function clampRange(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function clampPixelateSize(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(MIN_PIXELATE_SIZE, Math.min(MAX_PIXELATE_SIZE, Math.round(value)));
}

function isGlowMaterial(material: THREE.Material | undefined): boolean {
  return (
    material?.userData?.guratMode === 'glow' ||
    material?.userData?.guratShaderFx === 'light-rays'
  );
}

function isGlowMesh(mesh: THREE.Mesh): boolean {
  if (
    mesh.userData?.guratMode === 'glow' ||
    mesh.userData?.guratShaderFx === 'light-rays'
  ) {
    return true;
  }
  const mat = mesh.material;
  return !Array.isArray(mat) && isGlowMaterial(mat);
}

function isNonOccludingHelperMaterial(material: THREE.Material): boolean {
  return material instanceof THREE.ShadowMaterial || material.depthWrite === false;
}

export class PostProcessingPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly config: PostProcessConfig = { ...DEFAULT_CONFIG };
  private readonly prevClearColor = new THREE.Color();

  private width: number;
  private height: number;
  private dpr: number;
  private disposed = false;

  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private glowTarget: THREE.WebGLRenderTarget | null = null;
  private dofDepthTarget: THREE.WebGLRenderTarget | null = null;
  private dofDepthTexture: THREE.DepthTexture | null = null;
  private bloomCompositePass: ShaderPass | null = null;
  private dofPass: ShaderPass | null = null;
  private pixelatePass: ShaderPass | null = null;
  private paperGrainPass: ShaderPass | null = null;
  private outputPass: OutputPass | null = null;
  private occluderMaterial: THREE.MeshBasicMaterial | null = null;
  private readonly cutoutOccluders = new Map<THREE.Texture, Map<number, THREE.MeshBasicMaterial>>();

  constructor(renderer: THREE.WebGLRenderer, width?: number, height?: number, dpr?: number) {
    this.renderer = renderer;
    const rendererSize = new THREE.Vector2();
    renderer.getSize(rendererSize);
    const rendererDpr = renderer.getPixelRatio();

    this.width = sanitizeDimension(width, rendererSize.x || 1);
    this.height = sanitizeDimension(height, rendererSize.y || 1);
    this.dpr = sanitizeDpr(dpr, rendererDpr || 1);
  }

  setConfig(patch: Partial<PostProcessConfig>): void {
    if (patch.bloomEnabled !== undefined) {
      this.config.bloomEnabled = Boolean(patch.bloomEnabled);
    }
    if (patch.bloomStrength !== undefined) {
      this.config.bloomStrength = clampBloomStrength(
        patch.bloomStrength,
        this.config.bloomStrength,
      );
    }
    if (patch.paperGrainEnabled !== undefined) {
      this.config.paperGrainEnabled = Boolean(patch.paperGrainEnabled);
    }
    if (patch.paperGrainIntensity !== undefined) {
      this.config.paperGrainIntensity = clamp01(
        patch.paperGrainIntensity,
        this.config.paperGrainIntensity,
      );
    }
    if (patch.surfaceTexture !== undefined && isValidSurfaceTextureId(patch.surfaceTexture)) {
      this.config.surfaceTexture = patch.surfaceTexture;
    }
    if (patch.dofEnabled !== undefined) {
      this.config.dofEnabled = Boolean(patch.dofEnabled);
    }
    if (patch.dofFocus !== undefined) {
      this.config.dofFocus = clampRange(
        patch.dofFocus,
        MIN_DOF_FOCUS,
        MAX_DOF_FOCUS,
        this.config.dofFocus,
      );
    }
    if (patch.dofAperture !== undefined) {
      this.config.dofAperture = clampRange(
        patch.dofAperture,
        MIN_DOF_APERTURE,
        MAX_DOF_APERTURE,
        this.config.dofAperture,
      );
    }
    if (patch.pixelateEnabled !== undefined) {
      this.config.pixelateEnabled = Boolean(patch.pixelateEnabled);
    }
    if (patch.pixelateSize !== undefined) {
      this.config.pixelateSize = clampPixelateSize(
        patch.pixelateSize,
        this.config.pixelateSize,
      );
    }

    if (this.bloomPass) {
      this.bloomPass.strength = this.config.bloomStrength;
    }
    if (this.dofPass) {
      this.dofPass.uniforms.uDofFocus.value = this.config.dofFocus;
      this.dofPass.uniforms.uDofAperture.value = this.config.dofAperture;
    }
    if (this.pixelatePass) {
      this.pixelatePass.uniforms.uPixelSize.value = this.config.pixelateSize;
    }
    if (this.paperGrainPass) {
      this.paperGrainPass.uniforms.uIntensity.value = this.config.paperGrainIntensity;
      this.paperGrainPass.uniforms.uTextureType.value =
        SURFACE_TEXTURE_TO_INDEX[this.config.surfaceTexture];
    }
  }

  getConfig(): PostProcessConfig {
    return { ...this.config };
  }

  private isPaperGrainActive(): boolean {
    if (this.config.paperGrainIntensity <= 0) {
      return false;
    }
    return this.config.paperGrainEnabled || this.config.surfaceTexture !== 'smooth';
  }

  isBypassed(): boolean {
    return (
      !this.config.bloomEnabled &&
      !this.isPaperGrainActive() &&
      !this.config.dofEnabled &&
      !this.config.pixelateEnabled
    );
  }

  resize(width: number, height: number, dpr: number): void {
    if (this.disposed) return;

    this.width = sanitizeDimension(width, this.width);
    this.height = sanitizeDimension(height, this.height);
    this.dpr = sanitizeDpr(dpr, this.dpr);

    const effectiveWidth = Math.max(1, Math.round(this.width * this.dpr));
    const effectiveHeight = Math.max(1, Math.round(this.height * this.dpr));

    if (this.composer) {
      this.composer.setPixelRatio(this.dpr);
      this.composer.setSize(this.width, this.height);
    }
    if (this.dofPass) {
      (this.dofPass.uniforms.uResolution.value as THREE.Vector2).set(
        effectiveWidth,
        effectiveHeight,
      );
    }
    if (this.pixelatePass) {
      (this.pixelatePass.uniforms.uResolution.value as THREE.Vector2).set(
        effectiveWidth,
        effectiveHeight,
      );
    }
    if (this.paperGrainPass) {
      (this.paperGrainPass.uniforms.uResolution.value as THREE.Vector2).set(
        effectiveWidth,
        effectiveHeight,
      );
    }
    if (this.dofDepthTarget && this.dofDepthTexture) {
      const image = this.dofDepthTexture.image as { width: number; height: number };
      if (image.width !== effectiveWidth || image.height !== effectiveHeight) {
        image.width = effectiveWidth;
        image.height = effectiveHeight;
        this.dofDepthTexture.needsUpdate = true;
      }
      this.dofDepthTarget.setSize(effectiveWidth, effectiveHeight);
    }
    if (this.glowTarget) {
      this.glowTarget.setSize(
        Math.max(1, Math.round(effectiveWidth / 2)),
        Math.max(1, Math.round(effectiveHeight / 2)),
      );
    }
    if (this.bloomPass) {
      this.bloomPass.setSize(effectiveWidth, effectiveHeight);
    }
  }

  render(scene: THREE.Scene, camera: THREE.Camera, opts?: { skipPaperGrain?: boolean }): void {
    if (this.disposed) return;

    const useBloom = this.config.bloomEnabled;
    const useDof = this.config.dofEnabled;
    const usePixelate = this.config.pixelateEnabled;
    const usePaperGrain = this.isPaperGrainActive() && !opts?.skipPaperGrain;

    if (!useBloom && !useDof && !usePixelate && !usePaperGrain) {
      this.renderer.render(scene, camera);
      return;
    }

    this.ensureComposer(scene, camera);
    const composer = this.composer!;
    const renderPass = this.renderPass!;
    const bloomCompositePass = this.bloomCompositePass!;
    const dofPass = this.dofPass!;
    const pixelatePass = this.pixelatePass!;
    const paperGrainPass = this.paperGrainPass!;

    if (useBloom) {
      this.ensureBloomResources();
      this.renderGlowMask(scene, camera);
      bloomCompositePass.uniforms.tBloom.value =
        this.bloomPass!.renderTargetsHorizontal[0].texture;
    }

    if (useDof) {
      this.ensureDofResources();
      this.renderDofDepth(scene, camera);
      dofPass.uniforms.tDepth.value = this.dofDepthTexture;
      dofPass.uniforms.uDofFocus.value = this.config.dofFocus;
      dofPass.uniforms.uDofAperture.value = this.config.dofAperture;
      if (camera instanceof THREE.PerspectiveCamera) {
        dofPass.uniforms.uNear.value = camera.near;
        dofPass.uniforms.uFar.value = camera.far;
        dofPass.uniforms.uIsOrthographic.value = 0;
      } else if (camera instanceof THREE.OrthographicCamera) {
        dofPass.uniforms.uNear.value = camera.near;
        dofPass.uniforms.uFar.value = camera.far;
        dofPass.uniforms.uIsOrthographic.value = 1;
      } else {
        dofPass.uniforms.uNear.value = 0.1;
        dofPass.uniforms.uFar.value = 1000;
        dofPass.uniforms.uIsOrthographic.value = 0;
      }
      const effectiveWidth = Math.max(1, Math.round(this.width * this.dpr));
      const effectiveHeight = Math.max(1, Math.round(this.height * this.dpr));
      (dofPass.uniforms.uResolution.value as THREE.Vector2).set(effectiveWidth, effectiveHeight);
    }

    renderPass.scene = scene;
    renderPass.camera = camera;
    bloomCompositePass.enabled = useBloom;
    dofPass.enabled = useDof;
    pixelatePass.enabled = usePixelate;
    pixelatePass.uniforms.uPixelSize.value = this.config.pixelateSize;
    paperGrainPass.enabled = usePaperGrain;
    paperGrainPass.uniforms.uIntensity.value = this.config.paperGrainIntensity;
    paperGrainPass.uniforms.uTextureType.value =
      SURFACE_TEXTURE_TO_INDEX[this.config.surfaceTexture];

    const prevRenderTarget = this.renderer.getRenderTarget();
    const prevToneMapping = this.renderer.toneMapping;
    try {
      // Shaded/cutout materials apply ACESFilmic themselves so scene.background,
      // shadeless, and glow stay color-exact with zero OutputPass tone-mapping shift.
      this.renderer.toneMapping = THREE.NoToneMapping;
      composer.render();
    } finally {
      this.renderer.toneMapping = prevToneMapping;
      this.renderer.setRenderTarget(prevRenderTarget);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.bloomPass?.dispose();
    this.glowTarget?.dispose();
    this.dofDepthTexture?.dispose();
    this.dofDepthTarget?.dispose();
    this.bloomCompositePass?.dispose();
    this.dofPass?.dispose();
    this.pixelatePass?.dispose();
    this.paperGrainPass?.dispose();
    this.outputPass?.dispose();
    this.renderPass?.dispose();
    this.composer?.dispose();
    this.occluderMaterial?.dispose();
    for (const byAlpha of this.cutoutOccluders.values()) {
      for (const mat of byAlpha.values()) {
        mat.dispose();
      }
    }
    this.cutoutOccluders.clear();

    this.bloomPass = null;
    this.glowTarget = null;
    this.dofDepthTexture = null;
    this.dofDepthTarget = null;
    this.bloomCompositePass = null;
    this.dofPass = null;
    this.pixelatePass = null;
    this.paperGrainPass = null;
    this.outputPass = null;
    this.renderPass = null;
    this.composer = null;
    this.occluderMaterial = null;
  }

  private ensureComposer(scene: THREE.Scene, camera: THREE.Camera): void {
    if (this.composer) return;

    const effectiveWidth = Math.max(1, Math.round(this.width * this.dpr));
    const effectiveHeight = Math.max(1, Math.round(this.height * this.dpr));

    const composer = new EffectComposer(this.renderer);
    composer.setPixelRatio(this.dpr);
    composer.setSize(this.width, this.height);

    const renderPass = new RenderPass(scene, camera);
    const bloomCompositePass = new ShaderPass(BLOOM_COMPOSITE_SHADER);
    bloomCompositePass.enabled = false;

    const dofPass = new ShaderPass(DOF_SHADER);
    dofPass.enabled = false;
    dofPass.uniforms.uDofFocus.value = this.config.dofFocus;
    dofPass.uniforms.uDofAperture.value = this.config.dofAperture;
    (dofPass.uniforms.uResolution.value as THREE.Vector2).set(effectiveWidth, effectiveHeight);

    const pixelatePass = new ShaderPass(PIXELATE_SHADER);
    pixelatePass.enabled = false;
    pixelatePass.uniforms.uPixelSize.value = this.config.pixelateSize;
    (pixelatePass.uniforms.uResolution.value as THREE.Vector2).set(
      effectiveWidth,
      effectiveHeight,
    );

    const paperGrainPass = new ShaderPass(PAPER_GRAIN_SHADER);
    paperGrainPass.enabled = false;
    paperGrainPass.uniforms.uIntensity.value = this.config.paperGrainIntensity;
    paperGrainPass.uniforms.uTextureType.value =
      SURFACE_TEXTURE_TO_INDEX[this.config.surfaceTexture];
    (paperGrainPass.uniforms.uResolution.value as THREE.Vector2).set(
      effectiveWidth,
      effectiveHeight,
    );

    const outputPass = new OutputPass();

    // Order: linear scene -> sRGB (NoToneMapping) -> bloom -> DoF -> pixelate -> paper grain.
    composer.addPass(renderPass);
    composer.addPass(outputPass);
    composer.addPass(bloomCompositePass);
    composer.addPass(dofPass);
    composer.addPass(pixelatePass);
    composer.addPass(paperGrainPass);

    this.composer = composer;
    this.renderPass = renderPass;
    this.bloomCompositePass = bloomCompositePass;
    this.dofPass = dofPass;
    this.pixelatePass = pixelatePass;
    this.paperGrainPass = paperGrainPass;
    this.outputPass = outputPass;
  }

  private ensureDofResources(): void {
    if (this.dofDepthTarget && this.dofDepthTexture) return;

    const effectiveWidth = Math.max(1, Math.round(this.width * this.dpr));
    const effectiveHeight = Math.max(1, Math.round(this.height * this.dpr));

    const depthTexture = new THREE.DepthTexture(effectiveWidth, effectiveHeight);
    depthTexture.name = 'GuratPostProcess.dofDepth';
    depthTexture.minFilter = THREE.NearestFilter;
    depthTexture.magFilter = THREE.NearestFilter;
    depthTexture.wrapS = THREE.ClampToEdgeWrapping;
    depthTexture.wrapT = THREE.ClampToEdgeWrapping;

    this.dofDepthTexture = depthTexture;
    this.dofDepthTarget = new THREE.WebGLRenderTarget(effectiveWidth, effectiveHeight, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      stencilBuffer: false,
      depthTexture,
    });
    this.dofDepthTarget.texture.name = 'GuratPostProcess.dofDepthColor';
  }

  private renderDofDepth(scene: THREE.Scene, camera: THREE.Camera): void {
    const renderer = this.renderer;
    const depthTarget = this.dofDepthTarget!;

    const prevBackground = scene.background;
    renderer.getClearColor(this.prevClearColor);
    const prevClearAlpha = renderer.getClearAlpha();
    const prevRenderTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevShadowAutoUpdate = renderer.shadowMap.autoUpdate;

    const savedVisibilities: THREE.Object3D[] = [];
    scene.traverse((obj) => {
      if (!obj.visible) return;
      if (obj instanceof THREE.Mesh) {
        const mat = obj.material;
        const helperOnly = Array.isArray(mat)
          ? mat.every((entry) => isNonOccludingHelperMaterial(entry))
          : isNonOccludingHelperMaterial(mat);
        if (helperOnly) {
          savedVisibilities.push(obj);
          obj.visible = false;
        }
        return;
      }
      if (obj instanceof THREE.Line || obj instanceof THREE.Points) {
        savedVisibilities.push(obj);
        obj.visible = false;
      }
    });

    try {
      scene.background = null;
      renderer.shadowMap.autoUpdate = false;
      renderer.autoClear = false;
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(depthTarget);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);
    } finally {
      for (const obj of savedVisibilities) {
        obj.visible = true;
      }
      scene.background = prevBackground;
      renderer.setClearColor(this.prevClearColor, prevClearAlpha);
      renderer.setRenderTarget(prevRenderTarget);
      renderer.autoClear = prevAutoClear;
      renderer.shadowMap.autoUpdate = prevShadowAutoUpdate;
    }
  }

  private ensureBloomResources(): void {
    if (this.bloomPass && this.glowTarget && this.occluderMaterial) return;

    const effectiveWidth = Math.max(1, Math.round(this.width * this.dpr));
    const effectiveHeight = Math.max(1, Math.round(this.height * this.dpr));
    const halfWidth = Math.max(1, Math.round(effectiveWidth / 2));
    const halfHeight = Math.max(1, Math.round(effectiveHeight / 2));

    this.glowTarget = new THREE.WebGLRenderTarget(halfWidth, halfHeight, {
      type: THREE.HalfFloatType,
      depthBuffer: true,
    });
    this.glowTarget.texture.name = 'GuratPostProcess.glowMask';

    // Threshold is 0.0 so saturated low-luminance glow colors (e.g. pure red/blue) bloom cleanly.
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(effectiveWidth, effectiveHeight),
      this.config.bloomStrength,
      BLOOM_RADIUS,
      0.0,
    );
    this.bloomPass.renderToScreen = false;

    this.occluderMaterial = new THREE.MeshBasicMaterial({
      color: 0x000000,
      side: THREE.DoubleSide,
    });
  }

  private getOccluderForMaterial(material: THREE.Material): THREE.MeshBasicMaterial {
    if (
      'alphaTest' in material &&
      typeof material.alphaTest === 'number' &&
      material.alphaTest > 0 &&
      'map' in material &&
      material.map instanceof THREE.Texture
    ) {
      const map = material.map;
      const alphaTest = material.alphaTest;
      let byAlpha = this.cutoutOccluders.get(map);
      if (!byAlpha) {
        byAlpha = new Map<number, THREE.MeshBasicMaterial>();
        this.cutoutOccluders.set(map, byAlpha);
      }
      let cached = byAlpha.get(alphaTest);
      if (!cached) {
        cached = new THREE.MeshBasicMaterial({
          color: 0x000000,
          map,
          alphaTest,
          side: THREE.DoubleSide,
        });
        byAlpha.set(alphaTest, cached);
      }
      return cached;
    }
    return this.occluderMaterial!;
  }

  private renderGlowMask(scene: THREE.Scene, camera: THREE.Camera): void {
    const renderer = this.renderer;
    const glowTarget = this.glowTarget!;
    const bloomPass = this.bloomPass!;

    const prevBackground = scene.background;
    renderer.getClearColor(this.prevClearColor);
    const prevClearAlpha = renderer.getClearAlpha();
    const prevRenderTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevShadowAutoUpdate = renderer.shadowMap.autoUpdate;

    const savedMaterials: Array<{ mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }> =
      [];
    const savedVisibilities: THREE.Object3D[] = [];

    scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (isGlowMesh(obj)) {
          return;
        }
        const mat = obj.material;
        if (Array.isArray(mat)) {
          if (mat.some((entry) => isGlowMaterial(entry))) {
            savedMaterials.push({ mesh: obj, material: mat });
            obj.material = mat.map((entry) =>
              isGlowMaterial(entry) ? entry : this.getOccluderForMaterial(entry),
            );
          } else if (mat.some((entry) => !isNonOccludingHelperMaterial(entry))) {
            savedMaterials.push({ mesh: obj, material: mat });
            obj.material = mat.map((entry) => this.getOccluderForMaterial(entry));
          } else if (obj.visible) {
            savedVisibilities.push(obj);
            obj.visible = false;
          }
          return;
        }

        if (isNonOccludingHelperMaterial(mat)) {
          if (obj.visible) {
            savedVisibilities.push(obj);
            obj.visible = false;
          }
          return;
        }

        savedMaterials.push({ mesh: obj, material: mat });
        obj.material = this.getOccluderForMaterial(mat);
        return;
      }

      if (
        (obj instanceof THREE.Line || obj instanceof THREE.Points) &&
        obj.visible
      ) {
        savedVisibilities.push(obj);
        obj.visible = false;
      }
    });

    try {
      scene.background = null;
      renderer.shadowMap.autoUpdate = false;
      renderer.autoClear = false;
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(glowTarget);
      renderer.clear(true, true, true);
      renderer.render(scene, camera);

      bloomPass.strength = this.config.bloomStrength;
      bloomPass.render(renderer, glowTarget, glowTarget, 0, false);
    } finally {
      for (const entry of savedMaterials) {
        entry.mesh.material = entry.material;
      }
      for (const obj of savedVisibilities) {
        obj.visible = true;
      }
      scene.background = prevBackground;
      renderer.setClearColor(this.prevClearColor, prevClearAlpha);
      renderer.setRenderTarget(prevRenderTarget);
      renderer.autoClear = prevAutoClear;
      renderer.shadowMap.autoUpdate = prevShadowAutoUpdate;
    }
  }
}
