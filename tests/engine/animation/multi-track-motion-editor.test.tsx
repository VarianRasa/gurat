// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  applyMotionEasing,
  collectMotionActiveFrames,
  createDefaultMotionTrack,
  evaluateMotionTrackAtFrame,
  removeMotionKeyframe,
  upsertMotionKeyframe,
} from '../../../src/engine/animation/MotionTrackEvaluator';
import {
  createSyntheticWavDataUrl,
  extractWaveformPeaks,
  sanitizeAudioTrack,
} from '../../../src/engine/animation/AudioTrackManager';
import {
  createDefaultAnimationConfig,
  createDefaultProject,
  type AudioTrackData,
  type MotionTrackData,
} from '../../../src/engine/core/types';
import {
  deserializeGuratProject,
  serializeGuratProject,
} from '../../../src/storage/GuratSerializer';
import { createDefaultEngineSnapshot, type GuratEngine } from '../../../src/engine/core/GuratEngine';
import { useGuratStore } from '../../../src/ui/store/useGuratStore';
import { TimelineBar } from '../../../src/ui/components/TimelineBar';

afterEach(() => {
  cleanup();
  useGuratStore.setState({
    engine: null,
    snapshot: createDefaultEngineSnapshot(),
    timelineOpen: false,
    timelineOnionOpen: false,
  });
});

describe('Multi-Track Anime Motion Editor (Keyframes, Easing, Clip Timing, Live Perform, Audio & Persistence)', () => {
  it('evaluates independent multi-track keyframes (Background, Train Car, Smoke), easing curves, clip in/out visibility, and active frame range', () => {
    // 1. Background track: slow linear horizontal pan across frames 0..23
    let bgTrack: MotionTrackData = createDefaultMotionTrack('grp-bg');
    bgTrack = upsertMotionKeyframe(bgTrack, {
      frame: 0,
      position: [0, 0, -2],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      opacity: 1,
      easing: 'linear',
    });
    bgTrack = upsertMotionKeyframe(bgTrack, {
      frame: 20,
      position: [-4, 0, -2],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      opacity: 1,
      easing: 'linear',
    });

    const bgMid = evaluateMotionTrackAtFrame(bgTrack, 10);
    expect(bgMid.visible).toBe(true);
    expect(bgMid.position[0]).toBeCloseTo(-2.0, 3);
    expect(bgMid.hasMotion).toBe(true);

    // 2. Train Car track: ease-in-out rocking tilt + vertical bounce
    let trainTrack: MotionTrackData = createDefaultMotionTrack('grp-train');
    trainTrack = upsertMotionKeyframe(trainTrack, {
      frame: 0,
      position: [0, 0, 0],
      rotation: [0, 0, -0.1],
      scale: [1, 1, 1],
      opacity: 1,
      easing: 'ease-in-out',
    });
    trainTrack = upsertMotionKeyframe(trainTrack, {
      frame: 10,
      position: [0, 0.4, 0],
      rotation: [0, 0, 0.1],
      scale: [1, 1, 1],
      opacity: 1,
      easing: 'step',
    });
    trainTrack = upsertMotionKeyframe(trainTrack, {
      frame: 20,
      position: [0, 0, 0],
      rotation: [0, 0, -0.1],
      scale: [1, 1, 1],
      opacity: 1,
      easing: 'linear',
    });

    const trainQuarter = evaluateMotionTrackAtFrame(trainTrack, 2.5);
    // Cubic ease-in-out at t=0.25 is 4*(0.25)^3 = 0.0625 -> gentler start than linear 0.25
    expect(trainQuarter.position[1]).toBeCloseTo(0.4 * 0.0625, 3);
    // Step easing holds frame 10 pose until frame 20
    const trainStepHold = evaluateMotionTrackAtFrame(trainTrack, 15);
    expect(trainStepHold.position[1]).toBeCloseTo(0.4, 3);

    // 3. Smoke track: enters on frame 4, exits on frame 16, rises + expands + fades out
    let smokeTrack: MotionTrackData = {
      ...createDefaultMotionTrack('grp-smoke'),
      startFrame: 4,
      endFrame: 16,
    };
    smokeTrack = upsertMotionKeyframe(smokeTrack, {
      frame: 4,
      position: [0, 0.5, 0.2],
      rotation: [0, 0, 0],
      scale: [0.6, 0.6, 0.6],
      opacity: 0.9,
      easing: 'ease-out',
    });
    smokeTrack = upsertMotionKeyframe(smokeTrack, {
      frame: 16,
      position: [-1.5, 2.5, 0.2],
      rotation: [0, 0, 0.3],
      scale: [1.8, 1.8, 1.8],
      opacity: 0.05,
      easing: 'linear',
    });

    expect(evaluateMotionTrackAtFrame(smokeTrack, 3).visible).toBe(false);
    expect(evaluateMotionTrackAtFrame(smokeTrack, 17).visible).toBe(false);
    const smokeMid = evaluateMotionTrackAtFrame(smokeTrack, 10);
    expect(smokeMid.visible).toBe(true);
    expect(smokeMid.position[1]).toBeGreaterThan(1.5); // ease-out rises faster initially
    expect(smokeMid.opacity).toBeLessThan(0.5);

    // Delete keyframe works cleanly
    const removed = removeMotionKeyframe(bgTrack, 20);
    expect(removed.keyframes).toHaveLength(1);

    // Easing helper sanity
    expect(applyMotionEasing(0.5, 'linear')).toBeCloseTo(0.5, 4);
    expect(applyMotionEasing(0.5, 'step')).toBe(0);
    expect(applyMotionEasing(1, 'step')).toBe(1);

    // collectMotionActiveFrames detects frames driven solely by motion tracks (even with static artwork)
    const anim = {
      ...createDefaultAnimationConfig(),
      frameCount: 24,
      tracks: {
        'grp-bg': bgTrack,
        'grp-train': trainTrack,
        'grp-smoke': smokeTrack,
      },
    };
    const activeFrames = collectMotionActiveFrames(anim, []);
    expect(activeFrames[0]).toBe(0);
    expect(activeFrames[activeFrames.length - 1]).toBe(20);
  });

  it('persists multi-track keyframes, clip windows, and synthetic WAV audio track across .gurat round-trip and rejects unsafe payloads', () => {
    const wavUrl = createSyntheticWavDataUrl(1.2, 330, 8000);
    expect(wavUrl.startsWith('data:audio/wav;base64,')).toBe(true);

    const peaks = extractWaveformPeaks(new Float32Array([0.1, -0.5, 0.9, -0.2, 0.4, 0.8, -0.7, 0.3]), 8);
    expect(peaks).toHaveLength(8);
    expect(Math.max(...peaks)).toBeCloseTo(1, 2);

    const audioTrack: AudioTrackData = {
      id: 'audio-train-loop',
      name: 'Train Rhythm',
      mimeType: 'audio/wav',
      dataUrl: wavUrl,
      durationSec: 1.2,
      startFrame: 2,
      volume: 0.75,
      muted: false,
      waveformPeaks: peaks,
    };

    expect(sanitizeAudioTrack(audioTrack)).not.toBeNull();
    expect(
      sanitizeAudioTrack({ ...audioTrack, dataUrl: 'data:text/html;base64,PHNjcmlwdD4=' }),
    ).toBeNull();

    const project = createDefaultProject('anime-train', 'Anime Train Scene');
    project.animation = {
      ...createDefaultAnimationConfig(),
      enabled: true,
      frameCount: 24,
      fps: 12,
      tracks: {
        'group-1': {
          groupId: 'group-1',
          enabled: true,
          startFrame: 0,
          endFrame: 20,
          keyframes: [
            {
              frame: 0,
              position: [0, 0, 0],
              rotation: [0, 0, 0],
              scale: [1, 1, 1],
              opacity: 1,
              easing: 'ease-in-out',
            },
            {
              frame: 12,
              position: [1.5, 0.25, 0],
              rotation: [0, 0, 0.12],
              scale: [1.05, 1.05, 1],
              opacity: 0.9,
              easing: 'linear',
            },
          ],
        },
      },
      audioTracks: [audioTrack],
    };

    const json = serializeGuratProject(project);
    const parsed = deserializeGuratProject(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const animOut = parsed.project.animation!;
    expect(animOut.tracks?.['group-1']?.keyframes).toHaveLength(2);
    expect(animOut.tracks?.['group-1']?.keyframes[1].position).toEqual([1.5, 0.25, 0]);
    expect(animOut.tracks?.['group-1']?.endFrame).toBe(20);
    expect(animOut.audioTracks).toHaveLength(1);
    expect(animOut.audioTracks?.[0].name).toBe('Train Rhythm');
    expect(animOut.audioTracks?.[0].startFrame).toBe(2);

    // Reject prototype pollution in animation.tracks
    const evil = JSON.parse(json);
    const poisoned = json.replace(
      '"tracks":{',
      '"tracks":{"__proto__":{"polluted":true},',
    );
    expect(evil).toBeTruthy();
    expect(deserializeGuratProject(poisoned).ok).toBe(false);
  });

  it('wires Multi-Track Motion Editor UI in TimelineBar (Tracks toggle, + Key, Clip In/Out, Live Perform Pad, and Audio controls)', () => {
    const setGroupMotionKeyframe = vi.fn();
    const setGroupMotionClipRange = vi.fn();
    const startPerformRecording = vi.fn();
    const applyPerformGesture = vi.fn();
    const stopPerformRecording = vi.fn();
    const updateAudioTrack = vi.fn();
    const deleteAudioTrack = vi.fn();

    const snap = {
      ...createDefaultEngineSnapshot(),
      activeGroupId: 'grp-train',
      performRecordingGroupId: null as string | null,
      groups: [
        {
          id: 'grp-bg',
          name: 'Background',
          color: '#3b82f6',
          visible: true,
          locked: false,
          parentId: null,
          opacity: 1,
          isReference: false,
        },
        {
          id: 'grp-train',
          name: 'Train Car',
          color: '#ef4444',
          visible: true,
          locked: false,
          parentId: null,
          opacity: 1,
          isReference: false,
        },
      ],
      animation: {
        ...createDefaultAnimationConfig(),
        enabled: true,
        frameCount: 24,
        currentFrame: 4,
        audioTracks: [
          {
            id: 'a-1',
            name: 'Train SFX',
            mimeType: 'audio/wav',
            dataUrl: createSyntheticWavDataUrl(0.5),
            durationSec: 0.5,
            startFrame: 0,
            volume: 0.8,
            muted: false,
            waveformPeaks: [0.3, 0.8, 0.5, 0.9],
          },
        ],
      },
    };

    const listeners: Array<(s: typeof snap) => void> = [];
    const engine = {
      getSnapshot: () => snap,
      events: {
        on: (ev: string, fn: (s: typeof snap) => void) => {
          if (ev === 'snapshot') listeners.push(fn);
          return () => {};
        },
      },
      setActiveGroup: vi.fn(),
      setCurrentFrame: vi.fn(),
      setGroupMotionKeyframe,
      setGroupMotionClipRange,
      startPerformRecording: (gid: string, mode: string) => {
        startPerformRecording(gid, mode);
        snap.performRecordingGroupId = gid;
        listeners.forEach((fn) => fn({ ...snap }));
      },
      applyPerformGesture,
      stopPerformRecording: () => {
        stopPerformRecording();
        snap.performRecordingGroupId = null;
        listeners.forEach((fn) => fn({ ...snap }));
      },
      updateAudioTrack,
      deleteAudioTrack,
    } as unknown as GuratEngine;

    const detach = useGuratStore.getState().attachEngine(engine);
    act(() => {
      useGuratStore.setState({ timelineOpen: true });
    });

    render(<TimelineBar />);

    // Open Multi-Track Motion Editor
    fireEvent.click(screen.getByRole('button', { name: 'Multi-track motion editor' }));
    expect(screen.getByRole('region', { name: 'Multi-track motion editor' })).toBeTruthy();

    // Add keyframe + clip bounds
    fireEvent.click(screen.getByRole('button', { name: 'Add or update keyframe' }));
    expect(setGroupMotionKeyframe).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Set track clip start' }));
    expect(setGroupMotionClipRange).toHaveBeenCalledWith('grp-train', 4, null);

    // Start Live Perform recording & drag on Perform Pad
    fireEvent.click(screen.getByRole('button', { name: 'Perform live motion recording' }));
    expect(startPerformRecording).toHaveBeenCalledWith('grp-train', 'shake');

    const pad = screen.getByLabelText('Live Perform motion pad');
    fireEvent.pointerDown(pad, { clientX: 100, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(pad, { clientX: 124, clientY: 40, pointerId: 1 });
    fireEvent.pointerUp(pad, { clientX: 124, clientY: 40, pointerId: 1 });
    expect(applyPerformGesture).toHaveBeenCalledWith(24, -10);

    // Stop Perform recording
    fireEvent.click(screen.getByRole('button', { name: 'Perform live motion recording' }));
    expect(stopPerformRecording).toHaveBeenCalledTimes(1);

    // Audio controls
    fireEvent.click(screen.getByRole('button', { name: 'Mute Train SFX' }));
    expect(updateAudioTrack).toHaveBeenCalledWith('a-1', { muted: true });
    fireEvent.click(screen.getByRole('button', { name: 'Delete audio Train SFX' }));
    expect(deleteAudioTrack).toHaveBeenCalledWith('a-1');

    detach();
  });
});
