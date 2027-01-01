import * as THREE from 'three';
import type {
  BrushShaderFx,
  GrainTextureId,
  MaterialMode,
  PatternType,
  StrokeMaterialConfig,
} from '../core/types';
import { BrushTextureFactory, isStampGrainTexture } from './BrushTextureFactory';

export const PATTERN_INDEX: Record<PatternType, number> = {
  none: 0,
  dot: 1,
  line: 2,
  cross: 3,
  terrazzo: 4,
  stippled: 5,
};

export const SHADER_FX_INDEX: Record<BrushShaderFx, number> = {
  none: 0,
  fire: 1,
  electricity: 2,
  plasma: 3,
  comet: 4,
  'rainbow-wave': 5,
  shimmer: 6,
  'pulse-glow': 7,
  'water-flow': 8,
  'glass-prism': 9,
  'light-rays': 10,
};

const MIN_SHADER_SPEED = 0.2;
const MAX_SHADER_SPEED = 4.0;

function resolveShaderFxIndex(fx?: BrushShaderFx): number {
  if (!fx) return 0;
  return SHADER_FX_INDEX[fx] ?? 0;
}

function clampShaderSpeed(speed?: number): number {
  if (speed === undefined || !Number.isFinite(speed)) return 1.0;
  return Math.max(MIN_SHADER_SPEED, Math.min(MAX_SHADER_SPEED, speed));
}

export type LayerBlendMode = 'normal' | 'multiply' | 'screen';

export type LayerStencilRole =
  | 'none'
  | 'write-base'
  | 'clip-to-base'
  | 'write-mask'
  | 'test-unmasked';

export interface LayerCompositingModifiers {
  blendMode: LayerBlendMode;
  stencilRole: LayerStencilRole;
  stencilRef: number;
}

export interface GuratMaterialUniforms {
  uPatternType: { value: number };
  uPatternIntensity: { value: number };
  uPatternAngle: { value: number };
  uPatternContrast: { value: number };
  uPatternScale: { value: number };
  uPointColorReplace: { value: number };
  uRefTintMix: { value: number };
  uRefTintColor: { value: THREE.Color };
  uTime: { value: number };
  uShaderFx: { value: number };
  uShaderSpeed: { value: number };
  uLayerBlendPremul: { value: number };
  uToonEnabled?: { value: number };
}

const CUTOUT_ALPHA_TEST = 0.45;
const MIN_PATTERN_SCALE = 0.05;
const REF_TINT_COLOR = new THREE.Color('#6b9bd2');
const REF_TINT_MIX = 0.5;
const _tempTintColor = new THREE.Color();

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function clampPatternScale(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(MIN_PATTERN_SCALE, value);
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function buildPatternHeaderGlsl(isGlow: boolean, usePointDynamics: boolean): string {
  const glowVaryings = isGlow
    ? /* glsl */ `
varying vec3 vGuratViewNormal;
varying vec3 vGuratViewPos;
`
    : '';
  const pointVaryings = usePointDynamics
    ? '\nvarying float vPointOpacity;\nvarying vec3 vPointColor;\nuniform float uPointColorReplace;\nuniform float uRefTintMix;\nuniform vec3 uRefTintColor;\n'
    : '';

  return /* glsl */ `
varying vec2 vGuratUv;
${pointVaryings}${glowVaryings}
uniform float uPatternType;
uniform float uPatternIntensity;
uniform float uPatternAngle;
uniform float uPatternContrast;
uniform float uPatternScale;
uniform float uTime;
uniform float uShaderFx;
uniform float uShaderSpeed;
uniform float uLayerBlendPremul;

vec2 guratHash22( vec2 p ) {
	vec3 p3 = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	p3 += dot( p3, p3.yzx + 33.33 );
	return fract( ( p3.xx + p3.yz ) * p3.zy );
}

float guratFxNoise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	vec2 u = f * f * ( 3.0 - 2.0 * f );
	float a = guratHash22( i ).x;
	float b = guratHash22( i + vec2( 1.0, 0.0 ) ).x;
	float c = guratHash22( i + vec2( 0.0, 1.0 ) ).x;
	float d = guratHash22( i + vec2( 1.0, 1.0 ) ).x;
	return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}

float guratPatternMask( vec2 p, float pAa, float pType, float contrast ) {
	if ( pType < 1.5 ) {
		// 1: dot
		vec2 cell = fract( p ) - 0.5;
		float dist = length( cell );
		float radius = mix( 0.24, 0.34, contrast );
		float aa = max( pAa * 0.7, 0.014 );
		return 1.0 - smoothstep( radius - aa, radius + aa, dist );
	}
	if ( pType < 2.5 ) {
		// 2: line
		float wave = abs( fract( p.y ) - 0.5 );
		float halfWidth = mix( 0.13, 0.24, contrast );
		float aa = max( pAa * mix( 0.8, 0.35, contrast ), 0.012 );
		return 1.0 - smoothstep( halfWidth - aa, halfWidth + aa, wave );
	}
	if ( pType < 3.5 ) {
		// 3: cross
		float wx = abs( fract( p.x ) - 0.5 );
		float wy = abs( fract( p.y ) - 0.5 );
		float halfWidth = mix( 0.09, 0.17, contrast );
		float aa = max( pAa * mix( 0.8, 0.35, contrast ), 0.012 );
		float lx = 1.0 - smoothstep( halfWidth - aa, halfWidth + aa, wx );
		float ly = 1.0 - smoothstep( halfWidth - aa, halfWidth + aa, wy );
		return max( lx, ly );
	}
	if ( pType < 4.5 ) {
		// 4: terrazzo angular stone chips
		vec2 tp = p * 0.72;
		vec2 ip = floor( tp );
		vec2 fp = fract( tp );
		float mask = 0.0;
		float aa = max( pAa * 0.45, 0.014 );
		for ( int j = -1; j <= 1; j++ ) {
			for ( int i = -1; i <= 1; i++ ) {
				vec2 nb = vec2( float( i ), float( j ) );
				vec2 h = guratHash22( ip + nb );
				vec2 center = nb + 0.15 + 0.7 * h;
				vec2 diff = fp - center;
				float ang = h.x * 6.2831853;
				float cs = cos( ang );
				float sn = sin( ang );
				vec2 local = vec2( cs * diff.x - sn * diff.y, sn * diff.x + cs * diff.y );
				float aspect = mix( 0.55, 1.35, h.y );
				vec2 q = abs( vec2( local.x, local.y * aspect ) );
				float chipDist = max( q.x * 0.92 + q.y * 0.52, q.y * 1.05 );
				float chipSize = mix( 0.11, 0.24, fract( h.x * 13.7 + h.y * 7.3 ) );
				float chip = 1.0 - smoothstep( chipSize - aa, chipSize + aa, chipDist );
				float tone = mix( 0.65, 1.0, fract( h.y * 19.3 ) );
				mask = max( mask, chip * tone );
			}
		}
		return mask;
	}
	// 5: stippled fine organic dots (clamped away from cell edges)
	vec2 sp = p * 2.2;
	vec2 ip = floor( sp );
	vec2 fp = fract( sp ) - 0.5;
	vec2 h = guratHash22( ip );
	vec2 jitter = ( h - 0.5 ) * 0.44;
	float dist = length( fp - jitter );
	float radius = clamp( mix( 0.10, 0.22, h.x * h.y + 0.35 * contrast ), 0.08, 0.24 );
	float aa = max( pAa * 1.4, 0.02 );
	float present = step( 0.18, fract( h.x * 11.3 + h.y * 5.7 ) );
	return present * ( 1.0 - smoothstep( radius - aa, radius + aa, dist ) );
}
`;
}

const PATTERN_APPLY_GLSL = /* glsl */ `
	float guratCosA = cos( uPatternAngle );
	float guratSinA = sin( uPatternAngle );
	mat2 guratRot = mat2( guratCosA, -guratSinA, guratSinA, guratCosA );
	vec2 guratP = guratRot * ( vGuratUv * ( max( uPatternScale, 0.05 ) * 6.0 ) );
	float guratPAa = max( length( fwidth( guratP ) ), 0.01 );

	if ( uPatternType >= 0.5 ) {
		float guratContrast = clamp( uPatternContrast, 0.0, 1.0 );
		float guratIntensity = clamp( uPatternIntensity, 0.0, 1.0 );
		float guratMask = guratPatternMask( guratP, guratPAa, uPatternType, guratContrast );
		float guratLuma = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
		vec3 guratDarkMotif = diffuseColor.rgb * ( 0.58 - 0.46 * guratContrast );
		vec3 guratLightMotif = mix( diffuseColor.rgb, vec3( 0.98, 0.98, 0.99 ), 0.30 + 0.55 * guratContrast );
		vec3 guratMotifColor = mix( guratDarkMotif, guratLightMotif, step( guratLuma, 0.22 ) );
		diffuseColor.rgb = mix( diffuseColor.rgb, guratMotifColor, guratMask * guratIntensity );
	}
`;

const SHADER_FX_APPLY_GLSL = /* glsl */ `
	float guratFxBoost = 1.0;
	if ( uShaderFx >= 0.5 ) {
		float guratFxT = uTime * max( uShaderSpeed, 0.2 );
		vec2 guratFxUv = vGuratUv;
		if ( uShaderFx < 1.5 ) {
			// 1: fire (animated flame flicker + warm heat gradient)
			float n1 = guratFxNoise( vec2( guratFxUv.x * 3.5 - guratFxT * 2.8, guratFxUv.y * 4.5 + guratFxT * 0.9 ) );
			float n2 = guratFxNoise( vec2( guratFxUv.x * 7.2 - guratFxT * 5.2, guratFxUv.y * 9.0 ) );
			float edge = 1.0 - abs( guratFxUv.y * 2.0 - 1.0 );
			float heat = clamp( ( n1 * 0.62 + n2 * 0.38 ) * ( 0.45 + 0.85 * edge ), 0.0, 1.0 );
			vec3 fireCol = mix( vec3( 0.72, 0.08, 0.02 ), vec3( 1.0, 0.48, 0.06 ), smoothstep( 0.18, 0.55, heat ) );
			fireCol = mix( fireCol, vec3( 1.0, 0.95, 0.58 ), smoothstep( 0.58, 0.92, heat ) );
			diffuseColor.rgb = mix( diffuseColor.rgb * 0.45, fireCol, 0.85 );
			diffuseColor.a *= 0.42 + 0.58 * smoothstep( 0.08, 0.42, heat );
			guratFxBoost = 1.08 + 0.55 * heat;
		} else if ( uShaderFx < 2.5 ) {
			// 2: electricity (high-frequency electric bolt flicker along u)
			float boltWave = sin( guratFxUv.x * 16.0 - guratFxT * 18.0 + guratFxNoise( vec2( guratFxUv.x * 8.0, floor( guratFxT * 14.0 ) ) ) * 6.28318 );
			float arcDist = abs( ( guratFxUv.y - 0.5 ) - boltWave * 0.19 );
			float bolt = 1.0 - smoothstep( 0.03, 0.18, arcDist );
			float strobe = 0.72 + 0.28 * sin( guratFxT * 31.0 + guratFxUv.x * 5.0 );
			vec3 elecCol = mix( vec3( 0.15, 0.58, 1.0 ), vec3( 0.92, 0.98, 1.0 ), bolt );
			diffuseColor.rgb = mix( diffuseColor.rgb * 0.45, elecCol, 0.82 );
			diffuseColor.a *= 0.35 + 0.65 * clamp( bolt + 0.25, 0.0, 1.0 );
			guratFxBoost = ( 1.0 + 0.85 * bolt ) * strobe;
		} else if ( uShaderFx < 3.5 ) {
			// 3: plasma (dual-frequency iridescent energy waves)
			float wA = sin( guratFxUv.x * 4.5 - guratFxT * 2.2 + guratFxUv.y * 5.0 );
			float wB = cos( guratFxUv.x * 7.0 + guratFxT * 1.7 - guratFxUv.y * 6.28318 );
			float plasma = 0.5 + 0.5 * sin( ( wA + wB ) * 2.1 + guratFxT );
			vec3 pCol = 0.55 + 0.45 * cos( 6.28318 * ( plasma * 0.72 + vec3( 0.02, 0.36, 0.68 ) ) );
			diffuseColor.rgb = mix( diffuseColor.rgb * 0.35, pCol, 0.86 );
			guratFxBoost = 1.05 + 0.45 * plasma;
		} else if ( uShaderFx < 4.5 ) {
			// 4: comet (travelling luminous comet tail pulse along u)
			float cycle = fract( guratFxUv.x * 0.26 - guratFxT * 0.75 );
			float tail = pow( max( cycle, 0.001 ), 4.0 );
			float head = smoothstep( 0.90, 0.995, cycle );
			float core = clamp( tail * 0.85 + head, 0.0, 1.0 );
			vec3 cometCol = mix( diffuseColor.rgb, vec3( 1.0, 0.97, 0.85 ), core * 0.82 );
			diffuseColor.rgb = cometCol;
			diffuseColor.a *= 0.28 + 0.72 * core;
			guratFxBoost = 0.85 + 1.05 * core;
		} else if ( uShaderFx < 5.5 ) {
			// 5: rainbow-wave (continuous spectral hue shift travelling along stroke)
			float huePhase = guratFxUv.x * 0.32 - guratFxT * 0.65 + guratFxUv.y * 0.2;
			vec3 rainbow = 0.5 + 0.5 * cos( 6.28318 * ( huePhase + vec3( 0.0, 0.3333, 0.6667 ) ) );
			diffuseColor.rgb = mix( diffuseColor.rgb, rainbow, 0.88 );
			guratFxBoost = 1.12;
		} else if ( uShaderFx < 6.5 ) {
			// 6: shimmer (animated sparkling metallic/disco glints)
			vec2 cell = floor( guratFxUv * vec2( 12.0, 8.0 ) );
			vec2 h = guratHash22( cell );
			float spark = pow( max( 0.5 + 0.5 * sin( guratFxT * ( 4.0 + h.y * 6.0 ) + h.x * 6.28318 ), 0.0001 ), 8.0 );
			vec3 glint = mix( diffuseColor.rgb, vec3( 1.0, 0.99, 0.95 ), spark * 0.92 );
			diffuseColor.rgb = glint;
			guratFxBoost = 1.0 + 0.75 * spark;
		} else if ( uShaderFx < 7.5 ) {
			// 7: pulse-glow (smooth rhythmic luminous breathing)
			float wave = 0.5 + 0.5 * sin( guratFxT * 3.14159 - guratFxUv.x * 0.8 );
			diffuseColor.rgb = mix( diffuseColor.rgb * 0.78, min( diffuseColor.rgb * 1.35 + vec3( 0.08 ), vec3( 1.0 ) ), wave );
			guratFxBoost = 0.78 + 0.72 * wave;
		} else if ( uShaderFx < 8.5 ) {
			// 8: water-flow (scrolling liquid caustic shimmer along u)
			vec2 cUv = vec2( guratFxUv.x * 2.4 - guratFxT * 1.15, guratFxUv.y * 3.6 + sin( guratFxT * 0.9 ) * 0.25 );
			float w1 = sin( cUv.x * 4.2 + guratFxNoise( cUv * 2.0 ) * 3.8 );
			float w2 = sin( cUv.y * 5.0 - guratFxT * 1.4 + guratFxNoise( cUv * 2.8 + vec2( 3.1, 1.7 ) ) * 3.6 );
			float caustic = pow( max( clamp( 1.0 - abs( w1 * 0.5 + w2 * 0.5 ), 0.0, 1.0 ), 0.0001 ), 3.0 );
			vec3 waterCol = mix( diffuseColor.rgb * 0.72 + vec3( 0.0, 0.14, 0.26 ), vec3( 0.78, 0.97, 1.0 ), caustic * 0.86 );
			diffuseColor.rgb = waterCol;
			guratFxBoost = 0.95 + 0.45 * caustic;
		} else if ( uShaderFx < 9.5 ) {
			// 9: glass-prism (refracted caustic sheen + spectral RGB edge dispersion)
			float sweep = sin( guratFxUv.x * 5.2 - guratFxT * 1.35 + guratFxUv.y * 3.4 );
			float causticA = pow( max( 0.5 + 0.5 * sweep, 0.0001 ), 5.0 );
			float causticB = pow( max( guratFxNoise( vec2( guratFxUv.x * 4.8 + guratFxT * 0.55, guratFxUv.y * 6.0 - guratFxT * 0.35 ) ), 0.0001 ), 3.0 );
			float edgeBand = abs( guratFxUv.y * 2.0 - 1.0 );
			float prismPhase = guratFxUv.x * 0.45 + edgeBand * 0.85 - guratFxT * 0.32;
			vec3 prismTint = 0.55 + 0.45 * cos( 6.28318 * ( prismPhase + vec3( 0.02, 0.33, 0.68 ) ) );
			vec3 glassBody = mix( diffuseColor.rgb, mix( vec3( 0.86, 0.96, 1.0 ), prismTint, 0.42 ), 0.34 * edgeBand );
			diffuseColor.rgb = mix( glassBody, vec3( 1.0, 1.0, 1.0 ), clamp( causticA * 0.48 + causticB * 0.35, 0.0, 0.85 ) );
			guratFxBoost = 1.02 + 0.52 * clamp( causticA * 0.7 + causticB * 0.5, 0.0, 1.0 );
		} else {
			// 10: light-rays (volumetric radiant light shafts / pancaran cahaya + drifting motes)
			float crossEnvelope = pow( max( sin( clamp( guratFxUv.y, 0.0, 1.0 ) * 3.14159265 ), 0.0001 ), 1.35 );
			float ray1 = 0.5 + 0.5 * sin( guratFxUv.y * 15.0 + guratFxUv.x * 1.8 - guratFxT * 1.2 );
			float ray2 = 0.5 + 0.5 * sin( guratFxUv.y * 27.0 - guratFxUv.x * 2.6 + guratFxT * 0.85 );
			float rayMask = pow( clamp( ray1 * 0.62 + ray2 * 0.38, 0.0, 1.0 ), 1.7 );
			float beamFade = 0.65 + 0.35 * sin( guratFxUv.x * 1.4 - guratFxT * 0.9 );
			vec2 moteUv = vec2( guratFxUv.x * 9.0 - guratFxT * 0.65, guratFxUv.y * 6.0 + sin( guratFxT * 0.7 ) * 0.3 );
			vec2 moteCell = floor( moteUv );
			vec2 moteFract = fract( moteUv ) - 0.5;
			vec2 moteH = guratHash22( moteCell );
			float moteDist = length( moteFract - ( moteH - 0.5 ) * 0.45 );
			float moteSpark = ( 1.0 - smoothstep( 0.04, 0.16, moteDist ) ) * step( 0.58, moteH.x );
			float core = clamp( crossEnvelope * ( 0.42 + 0.58 * rayMask ) * beamFade + moteSpark * 0.65, 0.0, 1.0 );
			vec3 radiantCol = mix( diffuseColor.rgb, vec3( 1.0, 0.98, 0.90 ), clamp( core * 0.62 + moteSpark * 0.45, 0.0, 0.92 ) );
			diffuseColor.rgb = radiantCol;
			diffuseColor.a *= clamp( crossEnvelope * ( 0.24 + 0.76 * rayMask ) + moteSpark * 0.45, 0.0, 1.0 );
			guratFxBoost = 1.12 + 0.98 * core;
		}
	}
`;

const GLASS_SURFACE_GLSL = /* glsl */ `
	float guratGlassNLen = length( vGuratViewNormal );
	float guratGlassVLen = length( vGuratViewPos );
	vec3 guratGlassN = guratGlassNLen > 1e-5 ? ( vGuratViewNormal / guratGlassNLen ) : vec3( 0.0, 0.0, 1.0 );
	vec3 guratGlassV = guratGlassVLen > 1e-5 ? ( vGuratViewPos / guratGlassVLen ) : vec3( 0.0, 0.0, 1.0 );
	if ( dot( guratGlassN, guratGlassV ) < 0.0 ) {
		guratGlassN = -guratGlassN;
	}
	float guratGlassNdotV = clamp( dot( guratGlassN, guratGlassV ), 0.0, 1.0 );
	float guratGlassFresnel = pow( 1.0 - guratGlassNdotV, 2.45 );
	vec3 guratGlassL1 = normalize( vec3( 0.44, 0.78, 0.44 ) );
	vec3 guratGlassL2 = normalize( vec3( -0.60, 0.36, 0.71 ) );
	vec3 guratGlassH1 = normalize( guratGlassL1 + guratGlassV );
	vec3 guratGlassH2 = normalize( guratGlassL2 + guratGlassV );
	float guratGlassSpec1 = pow( max( dot( guratGlassN, guratGlassH1 ), 0.0 ), 72.0 );
	float guratGlassSpec2 = pow( max( dot( guratGlassN, guratGlassH2 ), 0.0 ), 28.0 ) * 0.38;
	vec3 guratGlassDispersion = vec3( 0.88, 0.96, 1.06 ) * ( 0.42 + 0.58 * guratGlassFresnel );
	vec3 guratGlassRim = mix( diffuseColor.rgb * 0.55 + vec3( 0.45 ), guratGlassDispersion, 0.62 ) * ( 0.28 + 1.05 * guratGlassFresnel );
	vec3 guratGlassSpec = vec3( 1.0, 0.995, 0.985 ) * ( guratGlassSpec1 * 1.35 + guratGlassSpec2 );
	outgoingLight = outgoingLight * 0.52 + guratGlassRim + guratGlassSpec;
	float guratGlassAlpha = diffuseColor.a * clamp( 0.26 + 0.66 * guratGlassFresnel + 0.48 * guratGlassSpec1, 0.20, 0.96 );
	diffuseColor.a = guratGlassAlpha;
`;

const GLOW_BOOST_GLSL = /* glsl */ `
	float guratNLen = length( vGuratViewNormal );
	float guratVLen = length( vGuratViewPos );
	vec3 guratN = guratNLen > 1e-5 ? ( vGuratViewNormal / guratNLen ) : vec3( 0.0, 0.0, 1.0 );
	vec3 guratV = guratVLen > 1e-5 ? ( vGuratViewPos / guratVLen ) : vec3( 0.0, 0.0, 1.0 );
	float guratGlowFacing = pow( max( abs( dot( guratN, guratV ) ), 1e-4 ), 1.35 );
	outgoingLight *= mix( 1.08, 1.55, guratGlowFacing );
`;

const TOON_HEADER_GLSL = /* glsl */ `
uniform float uToonEnabled;

vec3 guratAcesFilmic( vec3 color ) {
	const mat3 ACESInputMat = mat3(
		vec3( 0.59719, 0.07600, 0.02840 ),
		vec3( 0.35458, 0.90834, 0.13383 ),
		vec3( 0.04823, 0.01566, 0.83777 )
	);
	const mat3 ACESOutputMat = mat3(
		vec3(  1.60475, -0.10208, -0.00327 ),
		vec3( -0.53108,  1.10813, -0.07276 ),
		vec3( -0.07367, -0.00605,  1.07602 )
	);
	color *= ( 1.0 / 0.6 );
	color = ACESInputMat * color;
	vec3 a = color * ( color + 0.0245786 ) - 0.000090537;
	vec3 b = color * ( 0.983729 * color + 0.4329510 ) + 0.238081;
	color = a / b;
	color = ACESOutputMat * color;
	return clamp( color, 0.0, 1.0 );
}
`;

const TOON_APPLY_GLSL = /* glsl */ `
	if ( uToonEnabled > 0.5 ) {
		float guratBaseLuma = max( dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) * RECIPROCAL_PI, 1e-4 );
		float guratDirectLuma = dot( reflectedLight.directDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) );
		float guratLitLevel = guratDirectLuma / guratBaseLuma;
		float guratToonStep = 0.20;
		guratToonStep = mix( guratToonStep, 0.58, smoothstep( 0.16, 0.22, guratLitLevel ) );
		guratToonStep = mix( guratToonStep, 1.00, smoothstep( 0.54, 0.60, guratLitLevel ) );
		float guratBandBlend = smoothstep( 0.005, 0.03, guratLitLevel );
		float guratSafeDirect = max( guratDirectLuma, 1e-4 );
		float guratToonScale = mix( 1.0, ( guratToonStep * guratBaseLuma ) / guratSafeDirect, guratBandBlend );
		reflectedLight.directDiffuse *= guratToonScale;
		reflectedLight.indirectDiffuse *= 0.85;
		float guratSpecPeak = max( reflectedLight.directSpecular.r, max( reflectedLight.directSpecular.g, reflectedLight.directSpecular.b ) );
		reflectedLight.directSpecular *= smoothstep( 0.28, 0.36, guratSpecPeak );
	}
`;

const OPAQUE_GRAIN_TEXTURES: ReadonlySet<GrainTextureId> = new Set<GrainTextureId>([
  'solid',
  'gouache',
]);

function applySurfaceState(
  material: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial,
  mode: MaterialMode,
  opacity: number,
  grainId: GrainTextureId,
  hasCustomTip = false,
): void {
  const wasTransparent = material.transparent;
  const clampedOpacity = clamp01(Number.isFinite(opacity) ? opacity : 1);
  material.opacity = clampedOpacity;

  if (mode === 'cutout') {
    material.transparent = clampedOpacity < 0.999;
    material.depthWrite = clampedOpacity >= 0.999;
  } else if (mode === 'glass') {
    material.transparent = true;
    material.depthWrite = false;
  } else {
    const isAlphaTextured = hasCustomTip || !OPAQUE_GRAIN_TEXTURES.has(grainId);
    material.transparent = clampedOpacity < 0.999 || isAlphaTextured;
    material.depthWrite = !material.transparent;
  }

  if (material.userData.pixelCorrections) material.transparent = true;
  if (material.transparent !== wasTransparent) {
    material.needsUpdate = true;
  }
}

export class StrokeMaterialFactory {
  private readonly textures: BrushTextureFactory;
  private readonly materials = new Set<THREE.Material>();
  private readonly toonEnabledUniform = { value: 0 };
  private readonly sharedTimeUniform = { value: 0 };

  constructor(textures: BrushTextureFactory) {
    this.textures = textures;
  }

  setToonEnabled(enabled: boolean): void {
    this.toonEnabledUniform.value = enabled ? 1 : 0;
  }

  isToonEnabled(): boolean {
    return this.toonEnabledUniform.value >= 0.5;
  }

  updateTime(timeSec: number): void {
    this.sharedTimeUniform.value = Number.isFinite(timeSec) ? timeSec : 0;
  }

  getTime(): number {
    return this.sharedTimeUniform.value;
  }

  createMaterial(
    config: StrokeMaterialConfig,
    grainId: GrainTextureId,
    customTipDataUrl?: string,
    usePointOpacity = true,
    hasPointColor?: boolean,
    shaderFx?: BrushShaderFx,
    shaderSpeed?: number,
  ): THREE.Material {
    const mode = config.mode;
    const isGlass = mode === 'glass';
    const isLit = mode === 'shaded' || mode === 'cutout' || isGlass;
    const isGlow = mode === 'glow';
    const needsViewVectors = isGlow || isGlass;
    const resolvedFx: BrushShaderFx = shaderFx ?? 'none';
    const resolvedSpeed = clampShaderSpeed(shaderSpeed);
    const pointColorReplace =
      usePointOpacity && (hasPointColor ?? Boolean(config.gradientEndColor)) ? 1 : 0;
    const repeatWrap = !isStampGrainTexture(grainId);
    const customTexture = customTipDataUrl
      ? this.textures.getCustomTipTexture(customTipDataUrl, repeatWrap)
      : null;
    const hasCustomTip = customTexture !== null;
    const texture = customTexture ?? this.textures.getTexture(grainId);

    const uniforms: GuratMaterialUniforms = {
      uPatternType: { value: PATTERN_INDEX[config.pattern] ?? 0 },
      uPatternIntensity: { value: clamp01(config.patternIntensity) },
      uPatternAngle: { value: finiteOr(config.patternAngle, 0) },
      uPatternContrast: { value: clamp01(config.patternContrast) },
      uPatternScale: { value: clampPatternScale(config.patternScale) },
      uPointColorReplace: { value: pointColorReplace },
      uRefTintMix: { value: 0 },
      uRefTintColor: { value: REF_TINT_COLOR.clone() },
      uTime: this.sharedTimeUniform,
      uShaderFx: { value: resolveShaderFxIndex(resolvedFx) },
      uShaderSpeed: { value: resolvedSpeed },
      uLayerBlendPremul: { value: 0 },
      ...(isLit ? { uToonEnabled: this.toonEnabledUniform } : {}),
    };

    const material: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial = isLit
      ? new THREE.MeshStandardMaterial({
          color: config.color,
          map: texture,
          side: THREE.DoubleSide,
          roughness: isGlass ? 0.08 : mode === 'cutout' ? 0.78 : 0.72,
          metalness: isGlass ? 0.14 : mode === 'cutout' ? 0.0 : 0.04,
          alphaTest: mode === 'cutout' ? CUTOUT_ALPHA_TEST : 0,
          toneMapped: false,
        })
      : new THREE.MeshBasicMaterial({
          color: config.color,
          map: texture,
          side: THREE.DoubleSide,
          alphaTest: 0,
          toneMapped: false,
        });

    applySurfaceState(material, mode, config.opacity, grainId, hasCustomTip);

    material.userData.guratMode = mode;
    material.userData.guratGrainId = grainId;
    material.userData.guratCustomTipDataUrl = hasCustomTip ? customTipDataUrl : undefined;
    material.userData.guratHasCustomTip = hasCustomTip;
    material.userData.guratHasPointColor = pointColorReplace > 0.5;
    material.userData.guratShaderFx = resolvedFx;
    material.userData.guratShaderSpeed = resolvedSpeed;
    material.userData.guratUniforms = uniforms;
    material.userData.guratBaseColor = new THREE.Color(config.color);
    material.customProgramCacheKey = () =>
      `gurat-stroke-${mode}${usePointOpacity ? '' : '-fill'}`;

    material.onBeforeCompile = (shader) => {
      shader.uniforms.uPatternType = uniforms.uPatternType;
      shader.uniforms.uPatternIntensity = uniforms.uPatternIntensity;
      shader.uniforms.uPatternAngle = uniforms.uPatternAngle;
      shader.uniforms.uPatternContrast = uniforms.uPatternContrast;
      shader.uniforms.uPatternScale = uniforms.uPatternScale;
      shader.uniforms.uTime = this.sharedTimeUniform;
      shader.uniforms.uShaderFx = uniforms.uShaderFx;
      shader.uniforms.uShaderSpeed = uniforms.uShaderSpeed;
      shader.uniforms.uLayerBlendPremul = uniforms.uLayerBlendPremul;
      if (usePointOpacity) {
        shader.uniforms.uPointColorReplace = uniforms.uPointColorReplace;
        shader.uniforms.uRefTintMix = uniforms.uRefTintMix;
        shader.uniforms.uRefTintColor = uniforms.uRefTintColor;
      }
      if (isLit) {
        shader.uniforms.uToonEnabled = this.toonEnabledUniform;
      }

      const pointVertHeader = usePointOpacity
        ? 'attribute float aOpacity;\nattribute vec3 aColor;\nvarying float vPointOpacity;\nvarying vec3 vPointColor;\n'
        : '';
      const pointVertAssign = usePointOpacity
        ? '\tvPointOpacity = aOpacity;\n\tvPointColor = aColor;\n'
        : '';
      const vertexHeader = needsViewVectors
        ? `
varying vec2 vGuratUv;
${pointVertHeader}varying vec3 vGuratViewNormal;
varying vec3 vGuratViewPos;
`
        : `
varying vec2 vGuratUv;
${pointVertHeader}`;
      const vertexAssign = needsViewVectors
        ? `
	vGuratUv = uv;
${pointVertAssign}	vGuratViewNormal = normalMatrix * normal;
	vGuratViewPos = -mvPosition.xyz;
`
        : `
	vGuratUv = uv;
${pointVertAssign}`;

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${vertexHeader}`)
        .replace('#include <project_vertex>', `#include <project_vertex>\n${vertexAssign}`);

      const fragHeader = `${buildPatternHeaderGlsl(needsViewVectors, usePointOpacity)}${isLit ? TOON_HEADER_GLSL : ''}`;
      const pointFragApply = usePointOpacity
        ? `\tdiffuseColor.a *= vPointOpacity;\n\tvec3 guratVertexRgb = mix( vPointColor, uRefTintColor, uRefTintMix );\n\tdiffuseColor.rgb = mix( diffuseColor.rgb * vPointColor, guratVertexRgb, uPointColorReplace );\n`
        : '';
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${fragHeader}`)
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>\n${pointFragApply}${PATTERN_APPLY_GLSL}${SHADER_FX_APPLY_GLSL}`,
        );

      if (isLit) {
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${TOON_APPLY_GLSL}`)
          .replace(
            '#include <tonemapping_fragment>',
            '#include <tonemapping_fragment>\n\tgl_FragColor.rgb = guratAcesFilmic( max( gl_FragColor.rgb, vec3( 0.0 ) ) );\n\tif ( uLayerBlendPremul > 0.5 ) { gl_FragColor.rgb *= gl_FragColor.a; }',
          );
      } else {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <tonemapping_fragment>',
          '#include <tonemapping_fragment>\n\tif ( uLayerBlendPremul > 0.5 ) { gl_FragColor.rgb *= gl_FragColor.a; }',
        );
      }

      if (isGlow) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `${GLOW_BOOST_GLSL}\n\toutgoingLight *= guratFxBoost;\n#include <opaque_fragment>`,
        );
      } else if (isGlass) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `${GLASS_SURFACE_GLSL}\n\toutgoingLight *= guratFxBoost;\n#include <opaque_fragment>`,
        );
      } else {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          '\toutgoingLight *= guratFxBoost;\n#include <opaque_fragment>',
        );
      }
    };

    this.materials.add(material);
    return material;
  }

  createFillMaterial(
    config: StrokeMaterialConfig,
    textureImageDataUrl?: string,
    textureRepeatWrap = true,
  ): THREE.Material {
    const fillTexture = textureImageDataUrl
      ? this.textures.getFillImageTexture(textureImageDataUrl, textureRepeatWrap)
      : null;
    const effectiveConfig = fillTexture ? { ...config, color: '#ffffff' } : config;
    const material = this.createMaterial(effectiveConfig, 'solid', undefined, false);
    if (fillTexture) {
      const stdOrBasic = material as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
      stdOrBasic.map = fillTexture;
      stdOrBasic.needsUpdate = true;
      material.userData.guratFillTextureUrl = textureImageDataUrl;
      material.userData.guratFillTextureRepeat = textureRepeatWrap;
    } else {
      material.userData.guratFillTextureUrl = undefined;
      material.userData.guratFillTextureRepeat = undefined;
    }
    material.polygonOffset = true;
    material.polygonOffsetFactor = 1;
    material.polygonOffsetUnits = 1;
    return material;
  }

  updateMaterial(
    material: THREE.Material,
    config: StrokeMaterialConfig,
    hasPointColor?: boolean,
    shaderFx?: BrushShaderFx,
    shaderSpeed?: number,
  ): void {
    const stdOrBasic = material as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
    if ('color' in stdOrBasic && stdOrBasic.color instanceof THREE.Color) {
      stdOrBasic.color.set(config.color);
      if (material.userData.guratBaseColor instanceof THREE.Color) {
        material.userData.guratBaseColor.set(config.color);
      } else {
        material.userData.guratBaseColor = new THREE.Color(config.color);
      }
    }

    const mode = (material.userData.guratMode as MaterialMode | undefined) ?? config.mode;
    const grainId = (material.userData.guratGrainId as GrainTextureId | undefined) ?? 'solid';
    const hasCustomTip = Boolean(material.userData.guratHasCustomTip);
    applySurfaceState(stdOrBasic, mode, config.opacity, grainId, hasCustomTip);

    const uniforms = material.userData.guratUniforms as GuratMaterialUniforms | undefined;
    if (uniforms) {
      uniforms.uPatternType.value = PATTERN_INDEX[config.pattern] ?? 0;
      uniforms.uPatternIntensity.value = clamp01(config.patternIntensity);
      uniforms.uPatternAngle.value = finiteOr(config.patternAngle, 0);
      uniforms.uPatternContrast.value = clamp01(config.patternContrast);
      uniforms.uPatternScale.value = clampPatternScale(config.patternScale);
      if (shaderFx !== undefined) {
        uniforms.uShaderFx.value = resolveShaderFxIndex(shaderFx);
        material.userData.guratShaderFx = shaderFx;
      }
      if (shaderSpeed !== undefined) {
        const clamped = clampShaderSpeed(shaderSpeed);
        uniforms.uShaderSpeed.value = clamped;
        material.userData.guratShaderSpeed = clamped;
      }
      if (hasPointColor !== undefined) {
        uniforms.uPointColorReplace.value = hasPointColor ? 1 : 0;
        material.userData.guratHasPointColor = hasPointColor;
      } else if (config.gradientEndColor !== undefined) {
        const enabled = Boolean(config.gradientEndColor);
        uniforms.uPointColorReplace.value = enabled ? 1 : 0;
        material.userData.guratHasPointColor = enabled;
      }
    }
  }

  setPointColorMode(material: THREE.Material, enabled: boolean): void {
    const uniforms = material.userData.guratUniforms as GuratMaterialUniforms | undefined;
    if (uniforms) {
      uniforms.uPointColorReplace.value = enabled ? 1 : 0;
    }
    material.userData.guratHasPointColor = enabled;
  }

  applyRenderModifiers(
    material: THREE.Material,
    baseOpacity: number,
    opacityMultiplier: number,
    refTinted: boolean,
    tintColorOverride?: string | null,
    tintMixOverride?: number,
    compositing?: LayerCompositingModifiers,
  ): void {
    const targetTintColor =
      refTinted && tintColorOverride
        ? _tempTintColor.set(tintColorOverride)
        : REF_TINT_COLOR;
    const targetTintMix =
      refTinted && tintMixOverride !== undefined && Number.isFinite(tintMixOverride)
        ? clamp01(tintMixOverride)
        : REF_TINT_MIX;

    const stdOrBasic = material as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
    if ('color' in stdOrBasic && stdOrBasic.color instanceof THREE.Color) {
      if (!(material.userData.guratBaseColor instanceof THREE.Color)) {
        material.userData.guratBaseColor = stdOrBasic.color.clone();
      }
      const baseColor = material.userData.guratBaseColor as THREE.Color;
      stdOrBasic.color.copy(baseColor);
      if (refTinted) {
        stdOrBasic.color.lerp(targetTintColor, targetTintMix);
      }
    }

    const uniforms = material.userData.guratUniforms as GuratMaterialUniforms | undefined;
    if (uniforms) {
      uniforms.uRefTintColor.value.copy(refTinted ? targetTintColor : REF_TINT_COLOR);
      uniforms.uRefTintMix.value = refTinted ? targetTintMix : 0;
    }

    const mode = (material.userData.guratMode as MaterialMode | undefined) ?? 'shaded';
    const grainId = (material.userData.guratGrainId as GrainTextureId | undefined) ?? 'solid';
    const hasCustomTip = Boolean(material.userData.guratHasCustomTip);
    const safeBaseOpacity = clamp01(Number.isFinite(baseOpacity) ? baseOpacity : 1);
    const safeMultiplier = clamp01(Number.isFinite(opacityMultiplier) ? opacityMultiplier : 1);
    applySurfaceState(stdOrBasic, mode, safeBaseOpacity * safeMultiplier, grainId, hasCustomTip);

    // R2.1: Real-time WebGL Blend Mode & Hardware Stencil Clipping / Alpha Lock / Mask
    const blendMode: LayerBlendMode = compositing?.blendMode ?? 'normal';
    const stencilRole: LayerStencilRole = compositing?.stencilRole ?? 'none';
    const stencilRef = compositing?.stencilRef ?? 1;

    if (blendMode === 'multiply') {
      if (uniforms) uniforms.uLayerBlendPremul.value = 1;
      stdOrBasic.transparent = true;
      stdOrBasic.depthWrite = false;
      stdOrBasic.blending = THREE.CustomBlending;
      stdOrBasic.blendEquation = THREE.AddEquation;
      stdOrBasic.blendSrc = THREE.DstColorFactor;
      stdOrBasic.blendDst = THREE.OneMinusSrcAlphaFactor;
      stdOrBasic.blendEquationAlpha = THREE.AddEquation;
      stdOrBasic.blendSrcAlpha = THREE.OneFactor;
      stdOrBasic.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
    } else if (blendMode === 'screen') {
      if (uniforms) uniforms.uLayerBlendPremul.value = 1;
      stdOrBasic.transparent = true;
      stdOrBasic.depthWrite = false;
      stdOrBasic.blending = THREE.CustomBlending;
      stdOrBasic.blendEquation = THREE.AddEquation;
      stdOrBasic.blendSrc = THREE.OneMinusDstColorFactor;
      stdOrBasic.blendDst = THREE.OneFactor;
      stdOrBasic.blendEquationAlpha = THREE.AddEquation;
      stdOrBasic.blendSrcAlpha = THREE.OneFactor;
      stdOrBasic.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
    } else {
      if (uniforms) uniforms.uLayerBlendPremul.value = 0;
      stdOrBasic.blending = THREE.NormalBlending;
    }

    if (stencilRole === 'write-base') {
      stdOrBasic.colorWrite = true;
      stdOrBasic.stencilWrite = true;
      stdOrBasic.stencilRef = stencilRef & 0x7f;
      stdOrBasic.stencilWriteMask = 0x7f;
      stdOrBasic.stencilFuncMask = 0x7f;
      stdOrBasic.stencilFunc = THREE.AlwaysStencilFunc;
      stdOrBasic.stencilFail = THREE.KeepStencilOp;
      stdOrBasic.stencilZFail = THREE.KeepStencilOp;
      stdOrBasic.stencilZPass = THREE.ReplaceStencilOp;
    } else if (stencilRole === 'clip-to-base') {
      stdOrBasic.colorWrite = true;
      stdOrBasic.stencilWrite = true;
      stdOrBasic.stencilRef = stencilRef & 0x7f;
      stdOrBasic.stencilWriteMask = 0x00;
      stdOrBasic.stencilFuncMask = 0x7f;
      stdOrBasic.stencilFunc = THREE.EqualStencilFunc;
      stdOrBasic.stencilFail = THREE.KeepStencilOp;
      stdOrBasic.stencilZFail = THREE.KeepStencilOp;
      stdOrBasic.stencilZPass = THREE.KeepStencilOp;
    } else if (stencilRole === 'write-mask') {
      stdOrBasic.colorWrite = false;
      stdOrBasic.depthWrite = false;
      stdOrBasic.stencilWrite = true;
      stdOrBasic.stencilRef = 0x80;
      stdOrBasic.stencilWriteMask = 0x80;
      stdOrBasic.stencilFuncMask = 0x80;
      stdOrBasic.stencilFunc = THREE.AlwaysStencilFunc;
      stdOrBasic.stencilFail = THREE.KeepStencilOp;
      stdOrBasic.stencilZFail = THREE.KeepStencilOp;
      stdOrBasic.stencilZPass = THREE.ReplaceStencilOp;
    } else if (stencilRole === 'test-unmasked') {
      stdOrBasic.colorWrite = true;
      stdOrBasic.stencilWrite = true;
      stdOrBasic.stencilRef = 0x80;
      stdOrBasic.stencilWriteMask = 0x00;
      stdOrBasic.stencilFuncMask = 0x80;
      stdOrBasic.stencilFunc = THREE.NotEqualStencilFunc;
      stdOrBasic.stencilFail = THREE.KeepStencilOp;
      stdOrBasic.stencilZFail = THREE.KeepStencilOp;
      stdOrBasic.stencilZPass = THREE.KeepStencilOp;
    } else {
      stdOrBasic.colorWrite = true;
      stdOrBasic.stencilWrite = false;
    }
  }

  releaseMaterial(material: THREE.Material): void {
    this.materials.delete(material);
    material.dispose();
  }

  dispose(): void {
    for (const material of this.materials) {
      material.dispose();
    }
    this.materials.clear();
  }
}
