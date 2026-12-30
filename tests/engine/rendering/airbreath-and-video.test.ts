import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { PostProcessingPipeline } from '../../../src/engine/rendering/PostProcessingPipeline';
import {
  isVideoRecordingSupported,
  recordCanvasVideo,
  type VideoExportDriver,
  type VideoExportMode,
} from '../../../src/engine/export/VideoExporter';

function countBraceBalance(source: string): number {
  let depth = 0;
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') depth--;
    if (depth < 0) return -1;
  }
  return depth;
}

function createMockRenderer(opts?: {
  width?: number;
  height?: number;
  dpr?: number;
  onRender?: (scene: THREE.Scene, camera: THREE.Camera) => void;
}) {
  let width = opts?.width ?? 800;
  let height = opts?.height ?? 600;
  let dpr = opts?.dpr ?? 2;
  const clearColor = new THREE.Color('#f5f5f7');
  let clearAlpha = 1;
  let currentRenderTarget: THREE.WebGLRenderTarget | null = null;

  const renderer = {
    autoClear: true,
    autoClearColor: true,
    autoClearDepth: true,
    autoClearStencil: true,
    outputColorSpace: THREE.SRGBColorSpace,
    toneMapping: THREE.ACESFilmicToneMapping,
    toneMappingExposure: 1,
    shadowMap: {
      enabled: true,
      autoUpdate: true,
    },
    state: {
      buffers: {
        stencil: {
          setTest: vi.fn(),
          setFunc: vi.fn(),
        },
      },
    },
    getSize: vi.fn((target: THREE.Vector2) => target.set(width, height)),
    setSize: vi.fn((w: number, h: number) => {
      width = w;
      height = h;
    }),
    getPixelRatio: vi.fn(() => dpr),
    setPixelRatio: vi.fn((ratio: number) => {
      dpr = ratio;
    }),
    getClearColor: vi.fn((target: THREE.Color) => target.copy(clearColor)),
    setClearColor: vi.fn((color: THREE.ColorRepresentation, alpha?: number) => {
      clearColor.set(color);
      if (alpha !== undefined) {
        clearAlpha = alpha;
      }
    }),
    getClearAlpha: vi.fn(() => clearAlpha),
    setClearAlpha: vi.fn((alpha: number) => {
      clearAlpha = alpha;
    }),
    getRenderTarget: vi.fn(() => currentRenderTarget),
    setRenderTarget: vi.fn((target: THREE.WebGLRenderTarget | null) => {
      currentRenderTarget = target;
    }),
    clear: vi.fn(),
    clearDepth: vi.fn(),
    render: vi.fn((scene: THREE.Scene, camera: THREE.Camera) => {
      opts?.onRender?.(scene, camera);
    }),
  };

  return {
    renderer: renderer as unknown as THREE.WebGLRenderer,
    mocks: renderer,
    getState: () => ({
      width,
      height,
      dpr,
      clearColorHex: clearColor.getHexString(),
      clearAlpha,
      currentRenderTarget,
    }),
  };
}

interface AirbreathPipelineInternals {
  composer: {
    passes: unknown[];
    dispose: () => void;
  } | null;
  renderPass: unknown;
  outputPass: {
    material: THREE.RawShaderMaterial;
    dispose: () => void;
  } | null;
  bloomPass: { dispose: () => void } | null;
  bloomCompositePass: { enabled: boolean; dispose: () => void } | null;
  glowTarget: THREE.WebGLRenderTarget | null;
  dofDepthTarget: THREE.WebGLRenderTarget | null;
  dofDepthTexture: THREE.DepthTexture | null;
  dofPass: {
    enabled: boolean;
    uniforms: Record<string, { value: unknown }>;
    material: THREE.ShaderMaterial;
    dispose: () => void;
  } | null;
  pixelatePass: {
    enabled: boolean;
    uniforms: Record<string, { value: unknown }>;
    material: THREE.ShaderMaterial;
    dispose: () => void;
  } | null;
  paperGrainPass: {
    enabled: boolean;
    uniforms: Record<string, { value: unknown }>;
    material: THREE.ShaderMaterial;
    dispose: () => void;
  } | null;
}

describe('PostProcessingPipeline Airbreath DoF & Pixelation', () => {
  it('treats isBypassed() as true iff all 4 effects are disabled', () => {
    const { renderer, mocks } = createMockRenderer();
    const pipeline = new PostProcessingPipeline(renderer, 640, 480, 1);

    expect(pipeline.getConfig()).toEqual({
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
    });
    expect(pipeline.isBypassed()).toBe(true);

    const flags = [
      'bloomEnabled',
      'paperGrainEnabled',
      'dofEnabled',
      'pixelateEnabled',
    ] as const;

    for (const flag of flags) {
      pipeline.setConfig({
        bloomEnabled: false,
        paperGrainEnabled: false,
        dofEnabled: false,
        pixelateEnabled: false,
        [flag]: true,
      });
      expect(pipeline.isBypassed()).toBe(false);
    }

    pipeline.setConfig({
      bloomEnabled: false,
      paperGrainEnabled: false,
      dofEnabled: false,
      pixelateEnabled: false,
    });
    expect(pipeline.isBypassed()).toBe(true);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    pipeline.render(scene, camera);
    expect(mocks.render).toHaveBeenCalledTimes(1);

    pipeline.dispose();
  });

  it('clamps dofFocus, dofAperture, and pixelateSize and preserves fallback on non-finite input', () => {
    const { renderer } = createMockRenderer();
    const pipeline = new PostProcessingPipeline(renderer, 640, 480, 1);

    pipeline.setConfig({
      dofEnabled: true,
      dofFocus: -5,
      dofAperture: -0.1,
      pixelateEnabled: true,
      pixelateSize: 1,
    });
    expect(pipeline.getConfig().dofFocus).toBe(0.5);
    expect(pipeline.getConfig().dofAperture).toBe(0);
    expect(pipeline.getConfig().pixelateSize).toBe(2);

    pipeline.setConfig({
      dofFocus: 999,
      dofAperture: 2,
      pixelateSize: 64.4,
    });
    expect(pipeline.getConfig().dofFocus).toBe(40);
    expect(pipeline.getConfig().dofAperture).toBe(0.05);
    expect(pipeline.getConfig().pixelateSize).toBe(16);

    pipeline.setConfig({
      dofFocus: 12.5,
      dofAperture: 0.015,
      pixelateSize: 6.6,
    });
    expect(pipeline.getConfig().dofFocus).toBe(12.5);
    expect(pipeline.getConfig().dofAperture).toBe(0.015);
    expect(pipeline.getConfig().pixelateSize).toBe(7);

    pipeline.setConfig({
      dofFocus: Number.NaN,
      dofAperture: Number.POSITIVE_INFINITY,
      pixelateSize: Number.NaN,
    });
    expect(pipeline.getConfig().dofFocus).toBe(12.5);
    expect(pipeline.getConfig().dofAperture).toBe(0.015);
    expect(pipeline.getConfig().pixelateSize).toBe(7);

    pipeline.dispose();
  });

  it('renders a DepthTexture pass when DoF is enabled without allocating bloom, and keeps sRGB parity', () => {
    const solidMesh = new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshStandardMaterial({ color: '#ffffff' }),
    );
    const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.ShadowMaterial());
    const gridLines = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial(),
    );

    const scene = new THREE.Scene();
    const bgColor = new THREE.Color('#f5f5f7');
    scene.background = bgColor;
    scene.add(solidMesh, shadowPlane, gridLines);

    const camera = new THREE.PerspectiveCamera(40, 800 / 600, 0.25, 250);
    const passStates: Array<{
      renderTarget: THREE.WebGLRenderTarget | null;
      shadowVisible: boolean;
      gridVisible: boolean;
      background: THREE.Color | THREE.Texture | THREE.CubeTexture | null;
    }> = [];

    const { renderer, mocks, getState } = createMockRenderer({
      width: 800,
      height: 600,
      dpr: 2,
      onRender: (renderScene) => {
        if (renderScene !== scene) return;
        passStates.push({
          renderTarget: getState().currentRenderTarget,
          shadowVisible: shadowPlane.visible,
          gridVisible: gridLines.visible,
          background: scene.background,
        });
      },
    });

    const pipeline = new PostProcessingPipeline(renderer, 800, 600, 2);
    pipeline.setConfig({
      dofEnabled: true,
      dofFocus: 8.5,
      dofAperture: 0.012,
    });
    expect(pipeline.isBypassed()).toBe(false);

    pipeline.render(scene, camera);

    const internals = pipeline as unknown as AirbreathPipelineInternals;
    expect(internals.composer).not.toBeNull();
    expect(internals.bloomPass).toBeNull();
    expect(internals.glowTarget).toBeNull();
    expect(internals.dofDepthTarget).not.toBeNull();
    expect(internals.dofDepthTexture).toBeInstanceOf(THREE.DepthTexture);
    expect(internals.dofDepthTarget?.depthTexture).toBe(internals.dofDepthTexture);
    expect(internals.dofDepthTarget?.width).toBe(1600);
    expect(internals.dofDepthTarget?.height).toBe(1200);
    expect(internals.dofDepthTexture?.image.width).toBe(1600);
    expect(internals.dofDepthTexture?.image.height).toBe(1200);

    // Depth pass runs first with helpers hidden and null background
    expect(passStates).toHaveLength(2);
    expect(passStates[0].renderTarget).toBe(internals.dofDepthTarget);
    expect(passStates[0].shadowVisible).toBe(false);
    expect(passStates[0].gridVisible).toBe(false);
    expect(passStates[0].background).toBeNull();

    // Main RenderPass sees restored scene state
    expect(passStates[1].shadowVisible).toBe(true);
    expect(passStates[1].gridVisible).toBe(true);
    expect(passStates[1].background).toBe(bgColor);

    // Renderer toneMapping restored and OutputPass uses SRGB_TRANSFER only
    expect(mocks.toneMapping).toBe(THREE.ACESFilmicToneMapping);
    expect(internals.outputPass?.material.defines.SRGB_TRANSFER).toBe('');
    expect(internals.outputPass?.material.defines.ACES_FILMIC_TONE_MAPPING).toBeUndefined();
    expect(mocks.shadowMap.autoUpdate).toBe(true);
    expect(mocks.autoClear).toBe(true);
    expect(getState().clearColorHex).toBe('f5f5f7');
    expect(getState().clearAlpha).toBe(1);
    expect(getState().currentRenderTarget).toBeNull();

    // DoF uniforms and shader
    const dofPass = internals.dofPass!;
    expect(dofPass.enabled).toBe(true);
    expect(dofPass.uniforms.tDepth.value).toBe(internals.dofDepthTexture);
    expect(dofPass.uniforms.uDofFocus.value).toBeCloseTo(8.5);
    expect(dofPass.uniforms.uDofAperture.value).toBeCloseTo(0.012);
    expect(dofPass.uniforms.uNear.value).toBeCloseTo(0.25);
    expect(dofPass.uniforms.uFar.value).toBeCloseTo(250);
    expect(dofPass.uniforms.uIsOrthographic.value).toBe(0);
    expect(dofPass.uniforms.uResolution.value).toEqual(new THREE.Vector2(1600, 1200));

    const dofFrag = dofPass.material.fragmentShader;
    expect(countBraceBalance(dofFrag)).toBe(0);
    expect(dofFrag).toContain('uDofFocus');
    expect(dofFrag).toContain('uDofAperture');
    expect(dofFrag).toContain('12');
    expect(dofFrag).toContain('2.39996323');
    expect(dofFrag).toContain('textureLod( tDiffuse, sampleUv, 0.0 )');
    expect(dofFrag).toContain('textureLod( tDepth, sampleUv, 0.0 )');
    expect(dofFrag).not.toContain('ACES');

    // Orthographic camera updates uIsOrthographic
    const orthoCam = new THREE.OrthographicCamera(-5, 5, 5, -5, 1, 50);
    pipeline.render(scene, orthoCam);
    expect(dofPass.uniforms.uIsOrthographic.value).toBe(1);
    expect(dofPass.uniforms.uNear.value).toBeCloseTo(1);
    expect(dofPass.uniforms.uFar.value).toBeCloseTo(50);

    // Resize updates depth target and texture dimensions
    pipeline.resize(1000, 500, 1.5);
    expect(internals.dofDepthTarget?.width).toBe(1500);
    expect(internals.dofDepthTarget?.height).toBe(750);
    expect(internals.dofDepthTexture?.image.width).toBe(1500);
    expect(internals.dofDepthTexture?.image.height).toBe(750);
    expect(dofPass.uniforms.uResolution.value).toEqual(new THREE.Vector2(1500, 750));

    pipeline.dispose();
  });

  it('restores scene and renderer state if depth pass throws', () => {
    const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.ShadowMaterial());
    const gridLines = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial(),
    );
    const scene = new THREE.Scene();
    const bg = new THREE.Color('#ffffff');
    scene.background = bg;
    scene.add(shadowPlane, gridLines);
    const camera = new THREE.PerspectiveCamera();

    const { renderer, mocks, getState } = createMockRenderer({
      onRender: (renderScene) => {
        if (renderScene === scene) {
          throw new Error('depth pass failure');
        }
      },
    });

    const pipeline = new PostProcessingPipeline(renderer, 400, 300, 1);
    pipeline.setConfig({ dofEnabled: true });

    expect(() => pipeline.render(scene, camera)).toThrow('depth pass failure');
    expect(shadowPlane.visible).toBe(true);
    expect(gridLines.visible).toBe(true);
    expect(scene.background).toBe(bg);
    expect(mocks.autoClear).toBe(true);
    expect(mocks.shadowMap.autoUpdate).toBe(true);
    expect(getState().clearColorHex).toBe('f5f5f7');
    expect(getState().clearAlpha).toBe(1);
    expect(getState().currentRenderTarget).toBeNull();

    pipeline.dispose();
  });

  it('runs pixelatePass in sRGB space and respects skipPaperGrain independently', () => {
    const { renderer, mocks } = createMockRenderer({ width: 500, height: 400, dpr: 2 });
    const pipeline = new PostProcessingPipeline(renderer, 500, 400, 2);
    const internals = pipeline as unknown as AirbreathPipelineInternals;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();

    pipeline.setConfig({
      pixelateEnabled: true,
      pixelateSize: 8,
      paperGrainEnabled: true,
      paperGrainIntensity: 0.25,
    });
    expect(pipeline.isBypassed()).toBe(false);

    pipeline.render(scene, camera, { skipPaperGrain: true });

    expect(internals.composer).not.toBeNull();
    expect(internals.dofDepthTarget).toBeNull();
    expect(internals.bloomPass).toBeNull();
    expect(internals.pixelatePass?.enabled).toBe(true);
    expect(internals.paperGrainPass?.enabled).toBe(false);
    expect(internals.pixelatePass?.uniforms.uPixelSize.value).toBe(8);
    expect(internals.pixelatePass?.uniforms.uResolution.value).toEqual(new THREE.Vector2(1000, 800));
    expect(mocks.toneMapping).toBe(THREE.ACESFilmicToneMapping);

    const pixelFrag = internals.pixelatePass?.material.fragmentShader ?? '';
    expect(countBraceBalance(pixelFrag)).toBe(0);
    expect(pixelFrag).toContain('floor( vUv * res / pixelSize )');
    expect(pixelFrag).not.toContain('ACES');

    pipeline.render(scene, camera);
    expect(internals.pixelatePass?.enabled).toBe(true);
    expect(internals.paperGrainPass?.enabled).toBe(true);

    // Resize updates pixelatePass resolution
    pipeline.resize(640, 360, 2);
    expect(internals.pixelatePass?.uniforms.uResolution.value).toEqual(new THREE.Vector2(1280, 720));

    // Pass order: renderPass -> outputPass -> bloomCompositePass -> dofPass -> pixelatePass -> paperGrainPass
    expect(internals.composer?.passes).toEqual([
      internals.renderPass,
      internals.outputPass,
      internals.bloomCompositePass,
      internals.dofPass,
      internals.pixelatePass,
      internals.paperGrainPass,
    ]);

    pipeline.dispose();
  });

  it('disposes DoF depth target, depth texture, dofPass, and pixelatePass idempotently', () => {
    const { renderer } = createMockRenderer({ width: 640, height: 480, dpr: 1 });
    const pipeline = new PostProcessingPipeline(renderer, 640, 480, 1);
    const internals = pipeline as unknown as AirbreathPipelineInternals;

    pipeline.setConfig({
      dofEnabled: true,
      pixelateEnabled: true,
    });
    pipeline.render(new THREE.Scene(), new THREE.PerspectiveCamera());

    const depthTargetDispose = vi.spyOn(internals.dofDepthTarget!, 'dispose');
    const depthTexDispose = vi.spyOn(internals.dofDepthTexture!, 'dispose');
    const dofPassDispose = vi.spyOn(internals.dofPass!, 'dispose');
    const pixelatePassDispose = vi.spyOn(internals.pixelatePass!, 'dispose');

    pipeline.dispose();
    pipeline.dispose();

    expect(depthTargetDispose).toHaveBeenCalledTimes(1);
    expect(depthTexDispose).toHaveBeenCalledTimes(1);
    expect(dofPassDispose).toHaveBeenCalledTimes(1);
    expect(pixelatePassDispose).toHaveBeenCalledTimes(1);
    expect(internals.dofDepthTarget).toBeNull();
    expect(internals.dofDepthTexture).toBeNull();
    expect(internals.dofPass).toBeNull();
    expect(internals.pixelatePass).toBeNull();
  });
});

interface MockRecorderInstance {
  state: 'inactive' | 'recording' | 'paused';
  mimeType: string;
  options: { mimeType?: string } | undefined;
  stream: MediaStream;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  ondataavailable: ((ev: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  onerror: ((ev: { error?: unknown }) => void) | null;
}

function installMockMediaRecorder(opts?: {
  supportedMimes?: string[];
  emitChunk?: (mime: string) => Blob;
  deferStop?: boolean;
}) {
  const instances: MockRecorderInstance[] = [];
  const supported = new Set(opts?.supportedMimes ?? ['video/webm;codecs=vp9', 'video/webm']);

  class MockMediaRecorder {
    static isTypeSupported = vi.fn((mime: string) => supported.has(mime));
    state: 'inactive' | 'recording' | 'paused' = 'inactive';
    mimeType: string;
    options: { mimeType?: string } | undefined;
    stream: MediaStream;
    ondataavailable: ((ev: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: ((ev: { error?: unknown }) => void) | null = null;

    start = vi.fn(() => {
      this.state = 'recording';
    });

    stop = vi.fn(() => {
      if (this.state === 'inactive') return;
      this.state = 'inactive';
      const flush = () => {
        const chunk = opts?.emitChunk
          ? opts.emitChunk(this.mimeType)
          : new Blob([new Uint8Array([1, 2, 3, 4])], { type: this.mimeType });
        this.ondataavailable?.({ data: chunk });
        this.onstop?.();
      };
      if (opts?.deferStop) {
        queueMicrotask(flush);
      } else {
        flush();
      }
    });

    constructor(stream: MediaStream, options?: { mimeType?: string }) {
      this.stream = stream;
      this.options = options;
      this.mimeType = options?.mimeType ?? 'video/webm';
      instances.push(this as unknown as MockRecorderInstance);
    }
  }

  vi.stubGlobal('MediaRecorder', MockMediaRecorder);
  return { MockMediaRecorder, instances };
}

function createMockDriver(overrides?: Partial<VideoExportDriver>) {
  const stopTrack = vi.fn();
  const track = { stop: stopTrack } as unknown as MediaStreamTrack;
  const stream = { getTracks: vi.fn(() => [track]) } as unknown as MediaStream;
  const captureStream = vi.fn(() => stream);
  const canvas = { captureStream } as unknown as HTMLCanvasElement;
  const cleanup = vi.fn();
  const prepareRecording = vi.fn(() => cleanup);
  const stepFrame = vi.fn((_mode: VideoExportMode, _dtSec: number, _progress: number) => true);
  const renderFrame = vi.fn();
  const getBookmarkCount = vi.fn(() => 3);

  const driver: VideoExportDriver = {
    canvas,
    prepareRecording,
    stepFrame,
    renderFrame,
    getBookmarkCount,
    ...overrides,
  };

  return {
    driver,
    canvas,
    stream,
    stopTrack,
    captureStream,
    cleanup,
    prepareRecording,
    stepFrame,
    renderFrame,
    getBookmarkCount,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('VideoExporter', () => {
  it('reports video recording support accurately based on MediaRecorder and captureStream', () => {
    vi.stubGlobal('MediaRecorder', undefined);
    const { canvas } = createMockDriver();
    expect(isVideoRecordingSupported(canvas)).toBe(false);

    installMockMediaRecorder();
    expect(isVideoRecordingSupported(null)).toBe(false);
    expect(isVideoRecordingSupported({} as HTMLCanvasElement)).toBe(false);
    expect(isVideoRecordingSupported(canvas)).toBe(true);
  });

  it('rejects cleanly when MediaRecorder is unsupported', async () => {
    vi.stubGlobal('MediaRecorder', undefined);
    const { driver, prepareRecording } = createMockDriver();

    await expect(recordCanvasVideo(driver, { mode: 'turntable' })).rejects.toThrow(
      /not supported/i,
    );
    expect(prepareRecording).not.toHaveBeenCalled();
  });

  it('rejects cleanly when mode is sequence and bookmarkCount < 2', async () => {
    installMockMediaRecorder();
    const { driver, prepareRecording } = createMockDriver({
      getBookmarkCount: vi.fn(() => 1),
    });

    await expect(recordCanvasVideo(driver, { mode: 'sequence' })).rejects.toThrow(
      /at least 2/i,
    );
    expect(prepareRecording).not.toHaveBeenCalled();
  });

  it('negotiates MIME type in vp9 -> vp8 -> webm order', async () => {
    const { MockMediaRecorder, instances } = installMockMediaRecorder({
      supportedMimes: ['video/webm;codecs=vp8', 'video/webm'],
    });
    const { driver } = createMockDriver();

    const blob = await recordCanvasVideo(driver, {
      mode: 'turntable',
      fps: 20,
      durationSec: 0.1,
    });

    expect(MockMediaRecorder.isTypeSupported).toHaveBeenNthCalledWith(1, 'video/webm;codecs=vp9');
    expect(MockMediaRecorder.isTypeSupported).toHaveBeenNthCalledWith(2, 'video/webm;codecs=vp8');
    expect(instances[0].options?.mimeType).toBe('video/webm;codecs=vp8');
    expect(blob.type).toBe('video/webm;codecs=vp8');
    expect(blob.size).toBeGreaterThan(0);
  });

  it('records a turntable session, steps frames, reports progress, stops tracks, and cleans up', async () => {
    const { instances } = installMockMediaRecorder({
      supportedMimes: ['video/webm;codecs=vp9'],
    });
    const progressValues: number[] = [];
    const {
      driver,
      captureStream,
      stopTrack,
      cleanup,
      prepareRecording,
      stepFrame,
      renderFrame,
    } = createMockDriver();

    const blob = await recordCanvasVideo(driver, {
      mode: 'turntable',
      fps: 20,
      durationSec: 0.2,
      onProgress: (p) => progressValues.push(p),
    });

    expect(prepareRecording).toHaveBeenCalledTimes(1);
    expect(captureStream).toHaveBeenCalledWith(20);
    expect(instances).toHaveLength(1);
    expect(instances[0].start).toHaveBeenCalledTimes(1);
    expect(instances[0].stop).toHaveBeenCalledTimes(1);
    expect(stepFrame).toHaveBeenCalled();
    expect(renderFrame).toHaveBeenCalledTimes(stepFrame.mock.calls.length);
    for (const call of stepFrame.mock.calls) {
      expect(call[0]).toBe('turntable');
      expect(call[1]).toBeCloseTo(1 / 20);
    }
    expect(progressValues[0]).toBe(0);
    expect(progressValues[progressValues.length - 1]).toBe(1);
    for (let i = 1; i < progressValues.length; i++) {
      expect(progressValues[i]).toBeGreaterThanOrEqual(progressValues[i - 1]);
    }
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(blob.size).toBeGreaterThan(0);
  });

  it('records a sequence session and finishes when stepFrame returns false', async () => {
    installMockMediaRecorder();
    let calls = 0;
    const stepFrame = vi.fn(() => {
      calls += 1;
      return calls < 3;
    });
    const progressValues: number[] = [];
    const { driver, renderFrame, cleanup, stopTrack } = createMockDriver({
      stepFrame,
      getBookmarkCount: vi.fn(() => 2),
    });

    const blob = await recordCanvasVideo(driver, {
      mode: 'sequence',
      fps: 30,
      durationSec: 5,
      onProgress: (p) => progressValues.push(p),
    });

    expect(stepFrame).toHaveBeenCalledTimes(3);
    expect(renderFrame).toHaveBeenCalledTimes(3);
    expect(progressValues[progressValues.length - 1]).toBe(1);
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(blob.size).toBeGreaterThan(0);
  });

  it('aborts cleanly when AbortSignal fires, stopping recorder and tracks and running cleanup once', async () => {
    vi.useFakeTimers();
    const { instances } = installMockMediaRecorder({ deferStop: true });
    const controller = new AbortController();
    let calls = 0;
    const { driver, stopTrack, cleanup } = createMockDriver({
      stepFrame: vi.fn(() => {
        calls += 1;
        if (calls === 2) {
          controller.abort();
        }
        return true;
      }),
    });

    const promise = recordCanvasVideo(driver, {
      mode: 'turntable',
      fps: 30,
      durationSec: 2,
      signal: controller.signal,
    });

    const expectation = expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    await vi.runAllTimersAsync();
    await expectation;

    expect(instances[0].stop).toHaveBeenCalledTimes(1);
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('rejects immediately if AbortSignal is already aborted before start', async () => {
    installMockMediaRecorder();
    const controller = new AbortController();
    controller.abort();
    const { driver, prepareRecording } = createMockDriver();

    await expect(
      recordCanvasVideo(driver, {
        mode: 'turntable',
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(prepareRecording).not.toHaveBeenCalled();
  });

  it('paces subsequent ticks against wall-clock frame deadlines and clamps delay to >= 1ms', async () => {
    vi.useFakeTimers();
    const startMs = 1_000_000;
    vi.setSystemTime(startMs);
    installMockMediaRecorder();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');

    try {
      const renderDurationsMs = [20, 60, 0];
      let renderCall = 0;
      const { driver } = createMockDriver({
        renderFrame: vi.fn(() => {
          const elapsed = renderDurationsMs[renderCall] ?? 0;
          renderCall += 1;
          if (elapsed > 0) {
            vi.setSystemTime(Date.now() + elapsed);
          }
        }),
      });

      const promise = recordCanvasVideo(driver, {
        mode: 'turntable',
        fps: 20, // frameIntervalMs = 50
        durationSec: 0.15, // totalFrames = 3
      });

      // Frame 0 took 20ms -> next deadline at start+50ms -> delay 30ms
      expect(setTimeoutSpy.mock.calls.map((call) => call[1])).toEqual([30]);

      // Frame 1 starts at +50ms and takes 60ms (+110ms) -> behind +100ms deadline -> clamped to 1ms
      await vi.advanceTimersByTimeAsync(30);
      expect(setTimeoutSpy.mock.calls.map((call) => call[1])).toEqual([30, 1]);

      // Frame 2 starts at +111ms and takes 0ms -> next deadline at +150ms -> delay 39ms
      await vi.advanceTimersByTimeAsync(1);
      expect(setTimeoutSpy.mock.calls.map((call) => call[1])).toEqual([30, 1, 39]);

      await vi.advanceTimersByTimeAsync(39);
      const blob = await promise;
      expect(blob.size).toBeGreaterThan(0);
    } finally {
      setTimeoutSpy.mockRestore();
    }
  });

  it('cleans up and stops tracks if renderFrame throws mid-recording', async () => {
    const { instances } = installMockMediaRecorder();
    const { driver, stopTrack, cleanup } = createMockDriver({
      renderFrame: vi.fn(() => {
        throw new Error('webgl context lost');
      }),
    });

    await expect(
      recordCanvasVideo(driver, { mode: 'turntable', fps: 20, durationSec: 0.2 }),
    ).rejects.toThrow('webgl context lost');

    expect(instances[0].stop).toHaveBeenCalledTimes(1);
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });
});
