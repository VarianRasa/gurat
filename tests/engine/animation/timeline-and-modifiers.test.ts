import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  TimelineManager,
  computePopulatedFrames,
  evaluateFrameVisibility,
  ONION_SKIN_AFTER_COLOR,
  ONION_SKIN_BEFORE_COLOR,
} from '../../../src/engine/animation/TimelineManager';
import { BrushTextureFactory } from '../../../src/engine/brushes/BrushTextureFactory';
import { StrokeMaterialFactory } from '../../../src/engine/brushes/StrokeMaterialFactory';
import {
  createDefaultEngineSnapshot,
  GuratEngine,
} from '../../../src/engine/core/GuratEngine';
import {
  createDefaultAnimationConfig,
  createDefaultMaterial,
  createDefaultProject,
  type FillPolygonData,
  type StrokeData,
  type StrokePoint,
  type Vec3,
} from '../../../src/engine/core/types';
import {
  recordCanvasVideo,
  type VideoExportDriver,
  type VideoExportMode,
} from '../../../src/engine/export/VideoExporter';
import {
  applyLineBoilToStrokePoints,
  computeBuildOnDrawCount,
} from '../../../src/engine/stage/ModifierMath';
import {
  createDefaultGroupModifiers,
  StageManager,
} from '../../../src/engine/stage/StageManager';
import {
  deserializeGuratProject,
  serializeGuratProject,
} from '../../../src/storage/GuratSerializer';

function makePoint(pos: Vec3, normal: Vec3 = [0, 1, 0], t = 0): StrokePoint {
  return {
    position: [pos[0], pos[1], pos[2]],
    normal: [normal[0], normal[1], normal[2]],
    pressure: 0.8,
    tilt: [0, 0],
    t,
  };
}

function makeStroke(
  id: string,
  points: Vec3[],
  overrides?: Partial<Omit<StrokeData, 'id' | 'points'>>,
): StrokeData {
  return {
    id,
    groupId: overrides?.groupId ?? 'group-1',
    guideId: overrides?.guideId ?? null,
    ...(overrides?.canvasId !== undefined ? { canvasId: overrides.canvasId } : {}),
    ...(overrides?.canvasLayerId !== undefined ? { canvasLayerId: overrides.canvasLayerId } : {}),
    ...(overrides?.frameIndex !== undefined ? { frameIndex: overrides.frameIndex } : {}),
    brushId: overrides?.brushId ?? 'technical-pen',
    size: overrides?.size ?? 0.05,
    material: overrides?.material ? { ...overrides.material } : createDefaultMaterial(),
    points: points.map((p, i) =>
      makePoint(p, [0, 0, 1], points.length <= 1 ? 0 : i / (points.length - 1)),
    ),
  };
}

function makeFill(id: string, frameIndex?: number): FillPolygonData {
  return {
    id,
    groupId: 'group-1',
    guideId: null,
    canvasId: null,
    canvasLayerId: null,
    ...(frameIndex !== undefined ? { frameIndex } : {}),
    planeOrigin: [0, 0, 0],
    planeNormal: [0, 0, 1],
    planeTangent: [1, 0, 0],
    contour: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    material: createDefaultMaterial(),
  };
}

function installMockMediaRecorder() {
  class MockMediaRecorder {
    static isTypeSupported = vi.fn(() => true);
    mimeType: string;
    state: 'inactive' | 'recording' = 'inactive';
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onerror: ((e: Event) => void) | null = null;
    onstop: (() => void) | null = null;

    constructor(_stream: MediaStream, opts?: { mimeType?: string }) {
      this.mimeType = opts?.mimeType ?? 'video/webm';
    }

    start() {
      this.state = 'recording';
    }

    stop() {
      if (this.state === 'inactive') return;
      this.state = 'inactive';
      this.ondataavailable?.({
        data: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3])], {
          type: this.mimeType,
        }),
      });
      this.onstop?.();
    }
  }
  vi.stubGlobal('MediaRecorder', MockMediaRecorder);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('TimelineManager & Onion Skinning', () => {
  it('initializes defaults and clamps config updates safely', () => {
    const timeline = new TimelineManager();
    const initial = timeline.getConfig();
    expect(initial).toEqual({
      enabled: false,
      frameCount: 24,
      fps: 12,
      currentFrame: 0,
      loop: true,
      onionSkinEnabled: true,
      onionSkinBefore: 1,
      onionSkinAfter: 1,
      onionSkinOpacity: 0.25,
    });

    timeline.setFrameCount(500);
    expect(timeline.getConfig().frameCount).toBe(240);

    timeline.setFrameCount(0);
    expect(timeline.getConfig().frameCount).toBe(1);

    timeline.setFrameCount(12);
    timeline.setCurrentFrame(99);
    expect(timeline.getConfig().currentFrame).toBe(11);

    timeline.setFrameCount(5);
    expect(timeline.getConfig().currentFrame).toBe(4);

    timeline.setFps(24);
    expect(timeline.getConfig().fps).toBe(24);

    timeline.setConfig({
      onionSkinBefore: 99,
      onionSkinAfter: -2,
      onionSkinOpacity: 2.0,
    });
    expect(timeline.getConfig().onionSkinBefore).toBe(3);
    expect(timeline.getConfig().onionSkinAfter).toBe(0);
    expect(timeline.getConfig().onionSkinOpacity).toBe(0.6);

    timeline.setConfig({ onionSkinOpacity: 0.001 });
    expect(timeline.getConfig().onionSkinOpacity).toBe(0.05);
  });

  it('steps frames and handles loop vs non-loop playback via tick(dtSec)', () => {
    const timeline = new TimelineManager();
    timeline.setConfig({ frameCount: 4, fps: 12, loop: true, currentFrame: 0 });

    expect(timeline.stepPrev()).toBe(true);
    expect(timeline.getConfig().currentFrame).toBe(3);
    expect(timeline.stepNext()).toBe(true);
    expect(timeline.getConfig().currentFrame).toBe(0);

    // Loop playback wraps around
    timeline.play();
    expect(timeline.isPlaying()).toBe(true);
    expect(timeline.tick(1 / 24)).toBe(false);
    expect(timeline.getConfig().currentFrame).toBe(0);
    expect(timeline.tick(1 / 24)).toBe(true);
    expect(timeline.getConfig().currentFrame).toBe(1);
    expect(timeline.tick(3 / 12)).toBe(true);
    expect(timeline.getConfig().currentFrame).toBe(0);
    expect(timeline.isPlaying()).toBe(true);

    // Non-loop playback stops cleanly at final frame
    timeline.setConfig({ loop: false, currentFrame: 2 });
    timeline.play();
    expect(timeline.tick(1 / 12)).toBe(true);
    expect(timeline.getConfig().currentFrame).toBe(3);
    expect(timeline.isPlaying()).toBe(false);
    expect(timeline.tick(1 / 12)).toBe(false);

    // Stepping in non-loop clamps at bounds
    expect(timeline.stepNext()).toBe(false);
    expect(timeline.getConfig().currentFrame).toBe(3);
    timeline.setCurrentFrame(0);
    expect(timeline.stepPrev()).toBe(false);
    expect(timeline.getConfig().currentFrame).toBe(0);

    // Stop rewinds to frame 0 and pauses
    timeline.setCurrentFrame(2);
    timeline.play();
    timeline.stop();
    expect(timeline.isPlaying()).toBe(false);
    expect(timeline.getConfig().currentFrame).toBe(0);
  });

  it('evaluates static, active, green past & blue future onion-skin ghosts, and hides ghosts for export', () => {
    const config = {
      ...createDefaultAnimationConfig(),
      enabled: true,
      frameCount: 12,
      currentFrame: 5,
      onionSkinEnabled: true,
      onionSkinBefore: 2,
      onionSkinAfter: 2,
      onionSkinOpacity: 0.4,
    };

    // Static item (undefined) is always visible & editable
    expect(evaluateFrameVisibility(undefined, config, false)).toEqual({
      visible: true,
      editable: true,
      onionTint: null,
      opacityMul: 1,
    });
    expect(evaluateFrameVisibility(undefined, config, true)).toEqual({
      visible: true,
      editable: true,
      onionTint: null,
      opacityMul: 1,
    });

    // Active frame
    expect(evaluateFrameVisibility(5, config, false)).toEqual({
      visible: true,
      editable: true,
      onionTint: null,
      opacityMul: 1,
    });

    // Past ghosts (green)
    expect(evaluateFrameVisibility(4, config, false)).toEqual({
      visible: true,
      editable: false,
      onionTint: ONION_SKIN_BEFORE_COLOR,
      opacityMul: 0.4,
    });
    expect(evaluateFrameVisibility(3, config, false)).toEqual({
      visible: true,
      editable: false,
      onionTint: ONION_SKIN_BEFORE_COLOR,
      opacityMul: 0.2,
    });
    expect(evaluateFrameVisibility(2, config, false)).toEqual({
      visible: false,
      editable: false,
      onionTint: null,
      opacityMul: 0,
    });

    // Future ghosts (blue)
    expect(evaluateFrameVisibility(6, config, false)).toEqual({
      visible: true,
      editable: false,
      onionTint: ONION_SKIN_AFTER_COLOR,
      opacityMul: 0.4,
    });
    expect(evaluateFrameVisibility(7, config, false)).toEqual({
      visible: true,
      editable: false,
      onionTint: ONION_SKIN_AFTER_COLOR,
      opacityMul: 0.2,
    });
    expect(evaluateFrameVisibility(8, config, false)).toEqual({
      visible: false,
      editable: false,
      onionTint: null,
      opacityMul: 0,
    });

    // Export mode hides all onion-skin ghosts
    expect(evaluateFrameVisibility(4, config, true)).toEqual({
      visible: false,
      editable: false,
      onionTint: null,
      opacityMul: 0,
    });
    expect(evaluateFrameVisibility(6, config, true)).toEqual({
      visible: false,
      editable: false,
      onionTint: null,
      opacityMul: 0,
    });

    // Onion skin disabled hides non-active frames
    const noOnion = { ...config, onionSkinEnabled: false };
    expect(evaluateFrameVisibility(4, noOnion, false).visible).toBe(false);
    expect(evaluateFrameVisibility(6, noOnion, false).visible).toBe(false);
  });

  it('computes sorted unique populated frame indices ignoring static items and out-of-range indices', () => {
    const strokes = [
      makeStroke('s1', [[0, 0, 0]], { frameIndex: 3 }),
      makeStroke('s2', [[0, 0, 0]], { frameIndex: undefined }),
      makeStroke('s3', [[0, 0, 0]], { frameIndex: 1 }),
      makeStroke('s4', [[0, 0, 0]], { frameIndex: 3 }),
      makeStroke('s5', [[0, 0, 0]], { frameIndex: 15 }),
    ];
    const fills = [makeFill('f1', 0), makeFill('f2', 1), makeFill('f3', undefined)];
    expect(computePopulatedFrames(strokes, fills, 10)).toEqual([0, 1, 3]);
  });
});

describe('ModifierMath & StrokeMaterialFactory tint overrides', () => {
  it('applies deterministic discrete-stepped line boil without mutating inputs and preserves Z when requested', () => {
    const original: StrokePoint[] = [
      makePoint([1, 2, 3], [0, 0, 1], 0),
      makePoint([4, 5, 6], [0, 0, 1], 0.5),
      makePoint([7, 8, 9], [0, 0, 1], 1),
    ];
    const snapshot = original.map((p) => [...p.position]);

    const step0A = applyLineBoilToStrokePoints(original, 'stroke-abc', 0.01, 0.05, 10);
    const step0B = applyLineBoilToStrokePoints(original, 'stroke-abc', 0.09, 0.05, 10);
    const step1 = applyLineBoilToStrokePoints(original, 'stroke-abc', 0.11, 0.05, 10);
    const preservedZ = applyLineBoilToStrokePoints(original, 'stroke-abc', 0.11, 0.05, 10, true);

    // Original points never mutated
    expect(original.map((p) => p.position)).toEqual(snapshot);

    // Same discrete step => identical jittered points
    expect(step0A).toEqual(step0B);

    // Different step => shifted positions within amplitude
    expect(step1[0].position).not.toEqual(step0A[0].position);
    for (let i = 0; i < original.length; i++) {
      for (let axis = 0; axis < 3; axis++) {
        expect(Math.abs(step1[i].position[axis] - original[i].position[axis])).toBeLessThanOrEqual(
          0.05 + 1e-9,
        );
      }
      // preserveZ keeps localZ strictly invariant
      expect(preservedZ[i].position[2]).toBe(original[i].position[2]);
    }
    // Zero amplitude returns identical coordinates without mutating source references
    const zeroAmp = applyLineBoilToStrokePoints(original, 'stroke-abc', 0.5, 0, 10);
    expect(zeroAmp).toEqual(original);
    expect(zeroAmp[0]).not.toBe(original[0]);
  });

  it('computes triangle-aligned build-on draw range counts', () => {
    expect(computeBuildOnDrawCount(0, 0.5)).toBe(0);
    expect(computeBuildOnDrawCount(30, 0)).toBe(0);
    expect(computeBuildOnDrawCount(30, 1)).toBe(30);
    expect(computeBuildOnDrawCount(31, 1)).toBe(30);

    const mid = computeBuildOnDrawCount(30, 0.5);
    expect(mid % 3).toBe(0);
    expect(mid).toBe(15);

    const clampedHigh = computeBuildOnDrawCount(18, 2.5);
    expect(clampedHigh).toBe(18);
    const clampedLow = computeBuildOnDrawCount(18, -1);
    expect(clampedLow).toBe(0);
  });

  it('supports onion-skin color tint override on StrokeMaterialFactory without losing base color', () => {
    const texFactory = new BrushTextureFactory(16);
    const matFactory = new StrokeMaterialFactory(texFactory);
    const mat = matFactory.createMaterial(
      { ...createDefaultMaterial(), color: '#ff0000', opacity: 0.8 },
      'solid',
    ) as THREE.MeshStandardMaterial;

    matFactory.applyRenderModifiers(mat, 0.8, 0.5, true, ONION_SKIN_BEFORE_COLOR, 0.65);
    expect(mat.opacity).toBeCloseTo(0.4, 5);
    expect(mat.userData.guratUniforms.uRefTintMix.value).toBeCloseTo(0.65, 5);
    expect(mat.userData.guratUniforms.uRefTintColor.value.getHexString()).toBe(
      new THREE.Color(ONION_SKIN_BEFORE_COLOR).getHexString(),
    );

    // Clearing tint restores original red base color and zero mix
    matFactory.applyRenderModifiers(mat, 0.8, 1, false);
    expect(mat.color.getHexString()).toBe('ff0000');
    expect(mat.opacity).toBeCloseTo(0.8, 5);
    expect(mat.userData.guratUniforms.uRefTintMix.value).toBe(0);

    matFactory.dispose();
    texFactory.dispose();
  });
});

describe('StageManager Group Modifiers & GuratSerializer v3 Round-Trip', () => {
  it('creates default group modifiers and clamps patches in StageManager', () => {
    expect(createDefaultGroupModifiers()).toEqual({
      boilEnabled: false,
      boilAmplitude: 0.025,
      boilSpeed: 10,
      buildOnEnabled: false,
      buildOnProgress: 1,
      outlineEnabled: false,
      outlineWidth: 1.32,
      outlineColor: '#14161a',
    });

    const stage = new StageManager();
    expect(stage.setGroupModifiers('missing', { boilEnabled: true })).toBe(false);
    expect(
      stage.setGroupModifiers('group-1', {
        boilEnabled: true,
        boilAmplitude: 5,
        boilSpeed: 99,
        buildOnEnabled: true,
        buildOnProgress: -0.2,
        outlineEnabled: true,
        outlineWidth: 0.5,
        outlineColor: 'not-a-hex',
      }),
    ).toBe(true);

    const mod = stage.getGroup('group-1')?.modifiers;
    expect(mod).toEqual({
      boilEnabled: true,
      boilAmplitude: 0.15,
      boilSpeed: 24,
      buildOnEnabled: true,
      buildOnProgress: 0,
      outlineEnabled: true,
      outlineWidth: 1.05,
      outlineColor: '#14161a',
    });

    stage.setGroupModifiers('group-1', {
      boilSpeed: 1,
      buildOnProgress: 2,
      outlineWidth: 4,
      outlineColor: '#AABBCC',
    });
    const updated = stage.getGroup('group-1')?.modifiers;
    expect(updated?.boilSpeed).toBe(4);
    expect(updated?.buildOnProgress).toBe(1);
    expect(updated?.outlineWidth).toBe(2.0);
    expect(updated?.outlineColor).toBe('#aabbcc');
  });

  it('round-trips animation, stroke/fill frameIndex, and group modifiers while keeping legacy v3 backward-compatible', () => {
    const project = createDefaultProject('anim-proj', 'Walk Cycle');
    project.animation = {
      enabled: true,
      frameCount: 16,
      fps: 24,
      currentFrame: 3,
      loop: false,
      onionSkinEnabled: true,
      onionSkinBefore: 2,
      onionSkinAfter: 1,
      onionSkinOpacity: 0.35,
    };
    project.groups[0].modifiers = {
      boilEnabled: true,
      boilAmplitude: 0.04,
      boilSpeed: 8,
      buildOnEnabled: true,
      buildOnProgress: 0.65,
      outlineEnabled: true,
      outlineWidth: 1.5,
      outlineColor: '#222233',
    };
    project.strokes.push(
      makeStroke('s-frame-0', [[0, 0, 0], [1, 0, 0]], { frameIndex: 0 }),
      makeStroke('s-static', [[0, 1, 0], [1, 1, 0]]),
    );
    project.fills.push(makeFill('f-frame-3', 3), makeFill('f-static'));

    const json = serializeGuratProject(project);
    const parsed = deserializeGuratProject(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.project.animation).toEqual(project.animation);
    expect(parsed.project.groups[0].modifiers).toEqual(project.groups[0].modifiers);
    expect(parsed.project.strokes[0].frameIndex).toBe(0);
    expect(parsed.project.strokes[1].frameIndex).toBeUndefined();
    expect(parsed.project.fills[0].frameIndex).toBe(3);
    expect(parsed.project.fills[1].frameIndex).toBeUndefined();

    // Legacy v3 without animation / frameIndex / modifiers parses cleanly
    const legacy = createDefaultProject('legacy-proj', 'Legacy');
    const legacyParsed = deserializeGuratProject(JSON.stringify(legacy));
    expect(legacyParsed.ok).toBe(true);
    if (!legacyParsed.ok) return;
    expect(legacyParsed.project.animation).toBeUndefined();
    expect(legacyParsed.project.groups[0].modifiers).toBeUndefined();
  });

  it('rejects invalid frameIndex or malformed animation objects in GuratSerializer', () => {
    const project = createDefaultProject('bad-anim', 'Bad');
    project.strokes.push(makeStroke('s-bad', [[0, 0, 0]], { frameIndex: 0 }));
    const raw = JSON.parse(serializeGuratProject(project)) as Record<string, unknown>;
    (raw.strokes as Array<Record<string, unknown>>)[0].frameIndex = -1;
    expect(deserializeGuratProject(JSON.stringify(raw)).ok).toBe(false);

    (raw.strokes as Array<Record<string, unknown>>)[0].frameIndex = 1.5;
    expect(deserializeGuratProject(JSON.stringify(raw)).ok).toBe(false);

    (raw.strokes as Array<Record<string, unknown>>)[0].frameIndex = 0;
    raw.animation = 'invalid';
    expect(deserializeGuratProject(JSON.stringify(raw)).ok).toBe(false);
  });

  it('guards bookmark hingeAngles against prototype-pollution keys on both serialize and deserialize', () => {
    const project = createDefaultProject('proto-guard', 'Guard Test');
    const maliciousAngles = Object.create(null) as Record<string, number>;
    maliciousAngles['canvas-1'] = 45.123456;
    maliciousAngles['__proto__'] = 1;
    maliciousAngles['constructor'] = 2;
    maliciousAngles['prototype'] = 3;
    project.bookmarks = [
      {
        id: 'bm-1',
        name: 'Shot 1',
        camera: { target: [0, 0, 0], azimuth: 0, polar: 1, distance: 6, fov: 37.8 },
        thumbnailDataUrl: null,
        transitionMs: 600,
        hingeAngles: maliciousAngles,
      },
    ];

    const serialized = JSON.parse(serializeGuratProject(project)) as {
      bookmarks: Array<{ hingeAngles: Record<string, number> }>;
    };
    const serializedAngles = serialized.bookmarks[0].hingeAngles;
    expect(Object.prototype.hasOwnProperty.call(serializedAngles, '__proto__')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(serializedAngles, 'constructor')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(serializedAngles, 'prototype')).toBe(false);
    expect(serializedAngles['canvas-1']).toBeCloseTo(45.1235, 4);

    for (const forbidden of ['__proto__', 'constructor', 'prototype']) {
      const payload = JSON.stringify({
        ...createDefaultProject('proto-bad', 'Bad'),
        bookmarks: [
          {
            id: 'bm-bad',
            name: 'Bad Shot',
            camera: { target: [0, 0, 0], azimuth: 0, polar: 1, distance: 6, fov: 37.8 },
            thumbnailDataUrl: null,
            transitionMs: 600,
            hingeAngles: JSON.parse(`{"${forbidden}": 10}`),
          },
        ],
      });
      const res = deserializeGuratProject(payload);
      expect(res.ok).toBe(false);
    }
  });
});

describe('VideoExporter animation mode & GuratEngine API surface', () => {
  it('records valid WebM Blob in animation export mode and invokes restore cleanup', async () => {
    installMockMediaRecorder();
    const fakeCanvas = {
      captureStream: vi.fn(() => ({ getTracks: () => [{ stop: vi.fn() }] })),
    } as unknown as HTMLCanvasElement;

    const restoreSpy = vi.fn();
    const modesSeen: VideoExportMode[] = [];
    let frame = 0;

    const driver: VideoExportDriver = {
      canvas: fakeCanvas,
      prepareRecording: () => restoreSpy,
      stepFrame: (mode) => {
        modesSeen.push(mode);
        frame += 1;
        return frame < 4;
      },
      renderFrame: vi.fn(),
      getBookmarkCount: () => 0,
    };

    const blob = await recordCanvasVideo(driver, {
      mode: 'animation',
      fps: 12,
      durationSec: 4 / 12,
    });

    expect(blob).toBeInstanceOf(Blob);
    expect(blob.size).toBeGreaterThan(0);
    expect(blob.type).toContain('video/webm');
    expect(modesSeen).toEqual(['animation', 'animation', 'animation', 'animation']);
    // 4 animated frames + 1 closing hold redraw so the final frame receives its full duration
    expect(driver.renderFrame).toHaveBeenCalledTimes(5);
    expect(restoreSpy).toHaveBeenCalledTimes(1);
  });

  it('exposes animation and modifier facade methods on GuratEngine and defaults on EngineSnapshot', () => {
    const snap = createDefaultEngineSnapshot();
    expect(snap.animation).toEqual(createDefaultAnimationConfig());
    expect(snap.isPlayingAnimation).toBe(false);
    expect(snap.populatedFrames).toEqual([]);

    const expectedMethods = [
      'setAnimationEnabled',
      'setCurrentFrame',
      'stepAnimationFrame',
      'setAnimationFps',
      'setAnimationFrameCount',
      'setOnionSkin',
      'playAnimation',
      'pauseAnimation',
      'addAnimationFrame',
      'duplicateCurrentFrame',
      'clearCurrentFrame',
      'assignSelectedToCurrentFrame',
      'makeSelectedStatic',
      'setGroupModifiers',
    ] as const;

    for (const method of expectedMethods) {
      expect(typeof (GuratEngine.prototype as unknown as Record<string, unknown>)[method]).toBe(
        'function',
      );
    }
  });
});
