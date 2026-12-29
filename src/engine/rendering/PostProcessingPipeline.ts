import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

export interface PostProcessConfig {
  bloomEnabled: boolean;
  bloomStrength: number;
  paperGrainEnabled: boolean;
  paperGrainIntensity: number;
}

const DEFAULT_CONFIG: PostProcessConfig = {
  bloomEnabled: false,
  bloomStrength: 0.65,
  paperGrainEnabled: false,
  paperGrainIntensity: 0.18,
};

const MAX_BLOOM_STRENGTH = 3;
const BLOOM_RADIUS = 0.55;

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

const PAPER_GRAIN_SHADER = {
  name: 'GuratPaperGrainShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uIntensity: { value: DEFAULT_CONFIG.paperGrainIntensity },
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
	vec2 px = vUv * max( uResolution, vec2( 1.0 ) );
	float fine = guratGrainHash( floor( px ) ) - 0.5;
	float fiberX = guratValueNoise( vec2( px.x * 0.14, px.y * 0.65 ) ) - 0.5;
	float fiberY = guratValueNoise( vec2( px.x * 0.65, px.y * 0.14 ) ) - 0.5;
	float tooth = guratValueNoise( px * 0.22 ) - 0.5;
	float paper = fine * 0.35 + tooth * 0.35 + ( fiberX + fiberY ) * 0.15;
	float delta = paper * clamp( uIntensity, 0.0, 1.0 ) * 0.14;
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

function isGlowMaterial(material: THREE.Material | undefined): boolean {
  return material?.userData?.guratMode === 'glow';
}

function isGlowMesh(mesh: THREE.Mesh): boolean {
  if (mesh.userData?.guratMode === 'glow') {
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
  private bloomCompositePass: ShaderPass | null = null;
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

    if (this.bloomPass) {
      this.bloomPass.strength = this.config.bloomStrength;
    }
    if (this.paperGrainPass) {
      this.paperGrainPass.uniforms.uIntensity.value = this.config.paperGrainIntensity;
    }
  }

  getConfig(): PostProcessConfig {
    return { ...this.config };
  }

  isBypassed(): boolean {
    return !this.config.bloomEnabled && !this.config.paperGrainEnabled;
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
    if (this.paperGrainPass) {
      (this.paperGrainPass.uniforms.uResolution.value as THREE.Vector2).set(
        effectiveWidth,
        effectiveHeight,
      );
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
    const usePaperGrain = this.config.paperGrainEnabled && !opts?.skipPaperGrain;

    if (!useBloom && !usePaperGrain) {
      this.renderer.render(scene, camera);
      return;
    }

    this.ensureComposer(scene, camera);
    const composer = this.composer!;
    const renderPass = this.renderPass!;
    const bloomCompositePass = this.bloomCompositePass!;
    const paperGrainPass = this.paperGrainPass!;

    if (useBloom) {
      this.ensureBloomResources();
      this.renderGlowMask(scene, camera);
      bloomCompositePass.uniforms.tBloom.value =
        this.bloomPass!.renderTargetsHorizontal[0].texture;
    }

    renderPass.scene = scene;
    renderPass.camera = camera;
    bloomCompositePass.enabled = useBloom;
    paperGrainPass.enabled = usePaperGrain;
    paperGrainPass.uniforms.uIntensity.value = this.config.paperGrainIntensity;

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
    this.bloomCompositePass?.dispose();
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
    this.bloomCompositePass = null;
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

    const paperGrainPass = new ShaderPass(PAPER_GRAIN_SHADER);
    paperGrainPass.enabled = false;
    paperGrainPass.uniforms.uIntensity.value = this.config.paperGrainIntensity;
    (paperGrainPass.uniforms.uResolution.value as THREE.Vector2).set(
      effectiveWidth,
      effectiveHeight,
    );

    const outputPass = new OutputPass();

    // Order: linear scene -> sRGB (NoToneMapping) -> premultiplied-safe bloom -> perceptual sRGB grain.
    composer.addPass(renderPass);
    composer.addPass(outputPass);
    composer.addPass(bloomCompositePass);
    composer.addPass(paperGrainPass);

    this.composer = composer;
    this.renderPass = renderPass;
    this.bloomCompositePass = bloomCompositePass;
    this.paperGrainPass = paperGrainPass;
    this.outputPass = outputPass;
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
