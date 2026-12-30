import { describe, expect, it } from 'vitest';
import {
  BookmarkSequencer,
  type SequencerFrameOutput,
} from '../../../src/engine/camera/BookmarkSequencer';
import {
  CameraRig,
  SENSOR_HEIGHT_MM,
  focalLengthMmToFov,
  fovToFocalLengthMm,
} from '../../../src/engine/core/CameraRig';
import {
  createDefaultProject,
  type CameraState,
  type EnvironmentConfig,
} from '../../../src/engine/core/types';

function makeCamera(overrides: Partial<CameraState> = {}): CameraState {
  return {
    target: [0, 0, 0],
    azimuth: 0,
    polar: Math.PI / 3,
    distance: 10,
    fov: 37.8493,
    ...overrides,
  };
}

function makeEnv(overrides: Partial<EnvironmentConfig> = {}): EnvironmentConfig {
  return {
    ...createDefaultProject('seq-test').environment,
    ...overrides,
  };
}

function expectValidHexColor(hex: string | undefined): void {
  expect(hex).toMatch(/^#[0-9a-f]{6}$/i);
}

describe('Focal Length (mm) & Interior-Safe Near Plane (CameraRig)', () => {
  it('converts between vertical FOV degrees and 35mm focal length accurately', () => {
    expect(SENSOR_HEIGHT_MM).toBe(24);
    expect(focalLengthMmToFov(120)).toBeCloseTo(11.4212, 3);
    expect(fovToFocalLengthMm(focalLengthMmToFov(35))).toBeCloseTo(35, 5);
    expect(fovToFocalLengthMm(37.8493)).toBeCloseTo(35, 2);
  });

  it('accepts 120mm without clamping and clamps focal length strictly to 18..120mm', () => {
    const rig = new CameraRig(16 / 9);

    rig.setFocalLengthMm(120);
    expect(rig.getState().fov).toBeCloseTo(focalLengthMmToFov(120), 4);
    expect(rig.perspectiveCamera.fov).toBeCloseTo(11.4212, 3);
    expect(rig.getFocalLengthMm()).toBeCloseTo(120, 3);

    rig.setFocalLengthMm(500);
    expect(rig.getFocalLengthMm()).toBeCloseTo(120, 3);

    rig.setFocalLengthMm(10);
    expect(rig.getFocalLengthMm()).toBeCloseTo(18, 3);
    expect(rig.getState().fov).toBeCloseTo(focalLengthMmToFov(18), 4);

    const beforeInvalid = rig.getState().fov;
    rig.setFocalLengthMm(Number.NaN);
    rig.setFocalLengthMm(Number.POSITIVE_INFINITY);
    expect(rig.getState().fov).toBeCloseTo(beforeInvalid, 5);
  });

  it('handles non-finite or non-positive values in conversion helpers safely', () => {
    expect(Number.isFinite(focalLengthMmToFov(Number.NaN))).toBe(true);
    expect(Number.isFinite(focalLengthMmToFov(0))).toBe(true);
    expect(Number.isFinite(focalLengthMmToFov(-5))).toBe(true);
    expect(Number.isFinite(fovToFocalLengthMm(Number.NaN))).toBe(true);
  });

  it('adapts camera.near dynamically for interior portal safety and clamps to [0.015, 0.1]', () => {
    const rig = new CameraRig(16 / 9);

    rig.setState(makeCamera({ distance: 1.0 }));
    expect(rig.camera.near).toBeLessThanOrEqual(0.03);
    expect(rig.camera.near).toBeCloseTo(0.015, 5);

    rig.setState(makeCamera({ distance: 50 }));
    expect(rig.camera.near).toBeCloseTo(0.1, 5);

    // Zoom in and step update() so dynamic near updates during damping as well.
    const prevNear = rig.camera.near;
    const prevProjM14 = rig.camera.projectionMatrix.elements[14];
    rig.setState(makeCamera({ distance: 10 }));
    rig.zoom(-2000);
    for (let i = 0; i < 60; i++) {
      rig.update(0.05);
    }
    expect(rig.camera.near).toBeLessThan(prevNear);
    expect(rig.camera.near).toBeLessThanOrEqual(0.03);
    expect(rig.camera.projectionMatrix.elements[14]).not.toBeCloseTo(prevProjM14, 4);
  });
});

describe('BookmarkSequencer — Review Focus #5 (Shortest-Angle Wrap & Transient Lighting)', () => {
  it('sweeps camera azimuth and lightAzimuth along the shortest arc across ±π', () => {
    const seq = new BookmarkSequencer();
    const startCam = makeCamera({ azimuth: 3.0, polar: 1.0, distance: 8, fov: 35 });
    const startEnv = makeEnv({ backgroundColor: '#102030', lightAzimuth: 3.0, lightElevation: 0.4 });

    const target = seq.addBookmark({
      name: 'Wrap Target',
      camera: makeCamera({ azimuth: -3.0, polar: 1.2, distance: 6, fov: 25 }),
      thumbnailDataUrl: null,
      transitionMs: 1000,
      environmentOverride: {
        backgroundColor: '#506070',
        lightAzimuth: -3.0,
        lightElevation: 1.0,
        sunMode: 'moon',
        toonShading: true,
        bloomEnabled: true,
      },
    });

    expect(seq.flyToBookmark(target.id, startCam, startEnv)).toBe(true);
    expect(seq.isFlying()).toBe(true);
    expect(seq.isPlaying()).toBe(false);

    const mid = seq.tick(0.5);
    expect(mid).not.toBeNull();
    expect(Math.abs(mid!.camera.azimuth)).toBeGreaterThan(3.0);
    expect(mid!.transientEnv).not.toBeNull();
    expect(Math.abs(mid!.transientEnv!.lightAzimuth!)).toBeGreaterThan(3.0);
    expect(mid!.transientEnv!.backgroundColor).toBe('#304050');
    expect(mid!.transientEnv!.lightElevation).toBeCloseTo(0.7, 5);
    expect(mid!.transientEnv!.sunMode).toBe('moon');
    expect(mid!.transientEnv!.toonShading).toBe(true);
    expect(mid!.transientEnv!.bloomEnabled).toBe(true);

    const end = seq.tick(0.5);
    expect(end).not.toBeNull();
    expect(end!.progress).toBe(1);
    expect(end!.camera.azimuth).toBeCloseTo(-3.0, 5);
    expect(end!.transientEnv!.lightAzimuth).toBeCloseTo(-3.0, 5);
    expect(end!.transientEnv!.backgroundColor).toBe('#506070');
    expect(seq.isFlying()).toBe(false);
    expect(seq.tick(0.1)).toBeNull();

    // Reverse direction: -3.0 -> +3.0 must also cross ±π.
    const reverse = seq.addBookmark({
      name: 'Reverse Target',
      camera: makeCamera({ azimuth: 3.0 }),
      thumbnailDataUrl: null,
      transitionMs: 1000,
      environmentOverride: { lightAzimuth: 3.0 },
    });
    expect(seq.flyToBookmark(reverse.id, end!.camera, makeEnv({ lightAzimuth: -3.0 }))).toBe(true);
    const reverseMid = seq.tick(0.5);
    expect(Math.abs(reverseMid!.camera.azimuth)).toBeGreaterThan(3.0);
    expect(Math.abs(reverseMid!.transientEnv!.lightAzimuth!)).toBeGreaterThan(3.0);
  });

  it('plays twice as fast at 2x vs 1x, blends transient lighting, and never mutates caller env', () => {
    const startCam = makeCamera({ target: [0, 0, 0], azimuth: 0, distance: 10, fov: 37.8493 });
    const callerEnv = makeEnv({
      backgroundColor: '#000000',
      lightAzimuth: 0.2,
      lightElevation: 0.3,
      sunMode: 'sun',
      toonShading: false,
      bloomEnabled: false,
    });
    const envSnapshot = structuredClone(callerEnv);

    const buildSeq = () => {
      const seq = new BookmarkSequencer();
      seq.addBookmark({
        name: 'Shot 1',
        camera: makeCamera({ target: [0, 0, 0], azimuth: 0, distance: 10, fov: 37.8493 }),
        thumbnailDataUrl: null,
        transitionMs: 1000,
        environmentOverride: {
          backgroundColor: '#000000',
          lightAzimuth: 0.2,
          lightElevation: 0.3,
          sunMode: 'sun',
          toonShading: false,
          bloomEnabled: false,
        },
      });
      seq.addBookmark({
        name: 'Shot 2',
        camera: makeCamera({ target: [4, 2, -2], azimuth: 1.0, distance: 6, fov: 20 }),
        thumbnailDataUrl: null,
        transitionMs: 1000,
        environmentOverride: {
          backgroundColor: '#ffffff',
          lightAzimuth: 1.2,
          lightElevation: 1.1,
          sunMode: 'moon',
          toonShading: true,
          bloomEnabled: true,
        },
      });
      return seq;
    };

    const seq1x = buildSeq();
    seq1x.setSpeed(1);
    expect(seq1x.play(startCam, callerEnv)).toBe(true);
    const frame1x = seq1x.tick(0.4);

    const seq2x = buildSeq();
    seq2x.setSpeed(2);
    expect(seq2x.play(startCam, callerEnv)).toBe(true);
    const frame2x = seq2x.tick(0.2);

    const seqHalf = buildSeq();
    seqHalf.setSpeed(0.5);
    expect(seqHalf.play(startCam, callerEnv)).toBe(true);
    const frameHalf = seqHalf.tick(0.8);

    expect(frame1x).not.toBeNull();
    expect(frame2x).not.toBeNull();
    expect(frameHalf).not.toBeNull();
    expect(frame2x!.progress).toBeCloseTo(frame1x!.progress, 5);
    expect(frameHalf!.progress).toBeCloseTo(frame1x!.progress, 5);
    expect(frame2x!.camera.azimuth).toBeCloseTo(frame1x!.camera.azimuth, 5);
    expect(frame2x!.camera.fov).toBeCloseTo(frame1x!.camera.fov, 5);
    expect(frame2x!.transientEnv?.backgroundColor).toBe(frame1x!.transientEnv?.backgroundColor);
    expect(frame2x!.transientEnv?.lightAzimuth).toBeCloseTo(
      frame1x!.transientEnv!.lightAzimuth!,
      5,
    );
    expectValidHexColor(frame1x!.transientEnv?.backgroundColor);

    // Interrupt mid-flight stops immediately and leaves callerEnv untouched.
    seq2x.interrupt();
    expect(seq2x.isPlaying()).toBe(false);
    expect(seq2x.isFlying()).toBe(false);
    expect(seq2x.tick(0.5)).toBeNull();
    expect(seq2x.getTransientEnvironment()).not.toBeNull();
    seq2x.clearTransientEnvironment();
    expect(seq2x.getTransientEnvironment()).toBeNull();
    expect(callerEnv).toEqual(envSnapshot);
  });

  it('normalizes shorthand hex colors and clamps RGB hex lerp cleanly', () => {
    const seq = new BookmarkSequencer();
    const bm = seq.addBookmark({
      name: 'Short Hex',
      camera: makeCamera(),
      thumbnailDataUrl: null,
      transitionMs: 1000,
      environmentOverride: { backgroundColor: '#fff' },
    });

    seq.flyToBookmark(bm.id, makeCamera(), makeEnv({ backgroundColor: '#000' }));
    const quarter = seq.tick(0.25);
    expectValidHexColor(quarter!.transientEnv?.backgroundColor);
    // cubicInOut(0.25) = 4 * 0.015625 = 0.0625 -> 0.0625 * 255 = 15.9375 -> round 16 = 0x10
    expect(quarter!.transientEnv?.backgroundColor).toBe('#101010');
  });

  it('blends back from an overridden bookmark to base env when next bookmark has no override', () => {
    const seq = new BookmarkSequencer();
    const baseEnv = makeEnv({ backgroundColor: '#ffffff', lightAzimuth: 0.5, sunMode: 'sun' });
    const cam0 = makeCamera({ azimuth: 0 });
    const cam1 = makeCamera({ azimuth: 1 });

    seq.addBookmark({
      name: 'Moody',
      camera: cam0,
      thumbnailDataUrl: null,
      transitionMs: 1000,
      environmentOverride: { backgroundColor: '#000000', lightAzimuth: 1.5, sunMode: 'moon' },
    });
    seq.addBookmark({
      name: 'Default Mood',
      camera: cam1,
      thumbnailDataUrl: null,
      transitionMs: 1000,
    });

    expect(seq.play(cam0, baseEnv)).toBe(true);
    const mid = seq.tick(0.5);
    expect(mid!.transientEnv?.backgroundColor).toBe('#808080');
    expect(mid!.transientEnv?.lightAzimuth).toBeCloseTo(1.0, 5);
    expect(mid!.transientEnv?.sunMode).toBe('sun');

    const end = seq.tick(0.5);
    expect(end!.progress).toBe(1);
    expect(end!.transientEnv).toBeNull();
    expect(seq.getTransientEnvironment()).toBeNull();
    expect(seq.isPlaying()).toBe(false);
  });

  it('cross-fades smoothly without snapping when jumping or resuming from an active transient override', () => {
    const seq = new BookmarkSequencer();
    const dayBaseEnv = makeEnv({
      backgroundColor: '#ffffff',
      lightAzimuth: -3.0,
      sunMode: 'sun',
      bloomEnabled: false,
    });
    const camNight = makeCamera({ azimuth: 3.0 });
    const camDay = makeCamera({ azimuth: -3.0 });

    const nightBm = seq.addBookmark({
      name: 'Night',
      camera: camNight,
      thumbnailDataUrl: null,
      transitionMs: 1000,
      environmentOverride: {
        backgroundColor: '#000000',
        lightAzimuth: 3.0,
        sunMode: 'moon',
        bloomEnabled: true,
      },
    });
    seq.addBookmark({
      name: 'Day (Default)',
      camera: camDay,
      thumbnailDataUrl: null,
      transitionMs: 1000,
    });

    // Arrive at Night so transientEnv holds the Night override.
    expect(seq.flyToBookmark(nightBm.id, camDay, dayBaseEnv)).toBe(true);
    const atNight = seq.tick(1.0);
    expect(atNight?.transientEnv?.backgroundColor).toBe('#000000');

    // Step to un-overridden Day bookmark: must smoothly cross-fade instead of snapping to null.
    expect(seq.stepNext(camNight, dayBaseEnv)).toBe(true);
    const earlyFade = seq.tick(0.25);
    expect(earlyFade?.transientEnv).not.toBeNull();
    // cubicInOut(0.25) = 0.0625 -> 16 = 0x10 (not snapped to #ffffff / null)
    expect(earlyFade?.transientEnv?.backgroundColor).toBe('#101010');
    expect(Math.abs(earlyFade!.transientEnv!.lightAzimuth!)).toBeGreaterThan(3.0);
    expect(earlyFade?.transientEnv?.sunMode).toBe('moon');

    // Pause mid-fade and resume play(): must continue smoothly from the active transient mood.
    seq.pause();
    const pausedBg = seq.getTransientEnvironment()?.backgroundColor;
    expect(pausedBg).toBe('#101010');

    expect(seq.play(earlyFade!.camera, dayBaseEnv)).toBe(true);
    const resumedEarly = seq.tick(0.1);
    expect(resumedEarly?.transientEnv).not.toBeNull();
    expect(resumedEarly?.transientEnv?.backgroundColor).not.toBe('#ffffff');
    expect(resumedEarly?.transientEnv?.sunMode).toBe('moon');
    expect(resumedEarly?.transientEnv?.bloomEnabled).toBe(true);
    // Still close to the paused #101010 rather than resetting to #ffffff.
    expect(parseInt(resumedEarly!.transientEnv!.backgroundColor!.slice(1, 3), 16)).toBeLessThan(64);
  });
});

describe('BookmarkSequencer — CRUD, Reorder, Playback Guards & Serialization', () => {
  it('supports CRUD, collision-free IDs, reorder, and stepNext/stepPrev wrap-around', () => {
    const seq = new BookmarkSequencer();
    expect(seq.getActiveIndex()).toBe(-1);
    expect(seq.getSpeed()).toBe(1);
    expect(seq.play(makeCamera(), makeEnv())).toBe(false);
    expect(seq.stepNext(makeCamera(), makeEnv())).toBe(false);
    expect(seq.stepPrev(makeCamera(), makeEnv())).toBe(false);

    const a = seq.addBookmark({
      id: 'bookmark-1',
      name: 'A',
      camera: makeCamera({ azimuth: 0 }),
      thumbnailDataUrl: 'data:image/jpeg;base64,a',
      transitionMs: 1000,
    });
    const b = seq.addBookmark({
      name: 'B',
      camera: makeCamera({ azimuth: 1 }),
      thumbnailDataUrl: null,
      transitionMs: 800,
    });
    const c = seq.addBookmark({
      id: 'bookmark-1', // explicit collision must produce a unique id
      name: 'C',
      camera: makeCamera({ azimuth: 2 }),
      thumbnailDataUrl: null,
      transitionMs: 600,
    });

    expect(new Set([a.id, b.id, c.id]).size).toBe(3);

    expect(seq.updateBookmark(b.id, { transitionMs: 1200, name: 'B2' })).toBe(true);
    expect(seq.updateBookmark('missing', { name: 'Nope' })).toBe(false);
    expect(seq.getBookmark(b.id)?.name).toBe('B2');
    expect(seq.getBookmark(b.id)?.transitionMs).toBe(1200);

    seq.renameBookmark(c.id, 'C2');
    expect(seq.getBookmark(c.id)?.name).toBe('C2');

    // stepPrev from -1 wraps to last bookmark (C2).
    expect(seq.stepPrev(makeCamera(), makeEnv())).toBe(true);
    expect(seq.getActiveIndex()).toBe(2);
    // stepNext wraps from last (2) to first (0).
    expect(seq.stepNext(makeCamera(), makeEnv())).toBe(true);
    expect(seq.getActiveIndex()).toBe(0);

    // Reorder keeps activeIndex tracking A.
    seq.reorderBookmark(a.id, 2);
    expect(seq.getBookmarks().map((bm) => bm.id)).toEqual([b.id, c.id, a.id]);
    expect(seq.getActiveIndex()).toBe(2);

    // Deleting a bookmark before activeIndex shifts activeIndex cleanly.
    expect(seq.deleteBookmark(b.id)).toBe(true);
    expect(seq.deleteBookmark('missing')).toBe(false);
    expect(seq.getBookmarks().map((bm) => bm.id)).toEqual([c.id, a.id]);
    expect(seq.getActiveIndex()).toBe(1);
    expect(seq.isFlying()).toBe(false);
  });

  it('handles single-bookmark playback, pause/stop, zero transitionMs, and bad dtSec guards', () => {
    const seq = new BookmarkSequencer();
    seq.addBookmark({
      name: 'Solo',
      camera: makeCamera({ azimuth: 1.5 }),
      thumbnailDataUrl: null,
      transitionMs: 500,
    });

    expect(seq.play(makeCamera({ azimuth: 0 }), makeEnv())).toBe(true);
    expect(seq.isPlaying()).toBe(true);
    expect(seq.tick(0)).toBeNull();
    expect(seq.tick(-1)).toBeNull();
    expect(seq.tick(Number.NaN)).toBeNull();
    expect(seq.tick(Number.POSITIVE_INFINITY)).toBeNull();

    const mid = seq.tick(0.25);
    expect(mid).not.toBeNull();
    expect(mid!.progress).toBeCloseTo(0.5, 5);
    expect(mid!.activeIndex).toBe(0);

    seq.pause();
    expect(seq.isPlaying()).toBe(false);
    expect(seq.isFlying()).toBe(false);
    expect(seq.tick(0.5)).toBeNull();

    // Resume/play single bookmark finishes cleanly and stops.
    expect(seq.play(mid!.camera, makeEnv())).toBe(true);
    const done = seq.tick(1.0);
    expect(done).not.toBeNull();
    expect(done!.progress).toBe(1);
    expect(done!.camera.azimuth).toBeCloseTo(1.5, 5);
    expect(seq.isPlaying()).toBe(false);

    // Multi-segment zero transitionMs does not divide by zero or hang.
    seq.addBookmark({
      name: 'Instant',
      camera: makeCamera({ azimuth: 2.5 }),
      thumbnailDataUrl: null,
      transitionMs: 0,
      environmentOverride: { sunMode: 'moon' },
    });
    expect(seq.play(makeCamera({ azimuth: 0 }), makeEnv())).toBe(true);
    let last: SequencerFrameOutput | null = null;
    for (let i = 0; i < 5; i++) {
      const f = seq.tick(0.5);
      if (f) last = f;
    }
    expect(last?.camera.azimuth).toBeCloseTo(2.5, 5);
    expect(last?.transientEnv?.sunMode).toBe('moon');
    expect(seq.isPlaying()).toBe(false);

    seq.stop();
    expect(seq.getTransientEnvironment()).toBeNull();
  });

  it('defensively clones in getBookmarks, getBookmark, serialize, and hydrate', () => {
    const seq = new BookmarkSequencer();
    const input = {
      name: 'Immutable',
      camera: makeCamera({ target: [1, 2, 3] }),
      thumbnailDataUrl: null,
      transitionMs: 1200,
      environmentOverride: { backgroundColor: '#112233' },
      hingeAngles: { 'canvas-1': 0.5 },
    };

    const created = seq.addBookmark(input);
    input.camera.target[0] = 999;
    input.environmentOverride.backgroundColor = '#ffffff';
    input.hingeAngles['canvas-1'] = 3.14;
    created.camera.target[1] = 888;

    const fetched = seq.getBookmark(created.id)!;
    expect(fetched.camera.target).toEqual([1, 2, 3]);
    expect(fetched.environmentOverride?.backgroundColor).toBe('#112233');
    expect(fetched.hingeAngles?.['canvas-1']).toBe(0.5);
    fetched.camera.target[2] = 777;

    const serialized = seq.serialize();
    serialized[0].camera.target[0] = -123;
    expect(seq.getBookmarks()[0].camera.target).toEqual([1, 2, 3]);

    const seq2 = new BookmarkSequencer();
    const source = seq.serialize();
    seq2.hydrate(source);
    source[0].camera.target[0] = 456;
    source[0].hingeAngles!['canvas-1'] = 2.0;

    expect(seq2.getBookmarks()[0].camera.target).toEqual([1, 2, 3]);
    expect(seq2.getBookmarks()[0].hingeAngles?.['canvas-1']).toBe(0.5);
  });
});
