// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultMaterial,
  createDefaultProject,
  type GuratProject,
  type StrokeData,
} from '../../src/engine/core/types';
import {
  deserializeGuratProject,
  serializeGuratProject,
} from '../../src/storage/GuratSerializer';
import { ProjectStore } from '../../src/storage/ProjectStore';

function makeSampleStroke(overrides?: Partial<StrokeData>): StrokeData {
  return {
    id: 'stroke-1',
    groupId: 'group-1',
    guideId: null,
    brushId: 'tapered-ink',
    size: 0.123456,
    material: {
      ...createDefaultMaterial(),
      color: '#ff3366',
      opacity: 0.876543,
      mode: 'glow',
      pattern: 'terrazzo',
      patternIntensity: 0.456789,
      patternAngle: 1.234567,
      patternContrast: 0.789123,
      patternScale: 2.345678,
    },
    points: [
      {
        position: [1.234567, -0.00001, 3.987654],
        normal: [0, 1.00004, 0],
        pressure: 0.654321,
        tilt: [0.123456, -0.987654],
        t: 0,
      },
      {
        position: [2.345678, 4.567891, -6.789123],
        normal: [0.5773502, 0.5773502, 0.5773502],
        pressure: 0.99999,
        tilt: [-0.222222, 0.333333],
        t: 1,
      },
    ],
    ...overrides,
  };
}

describe('GuratSerializer', () => {
  it('round-trips a project with 4-decimal numeric compaction without mutating input', () => {
    const project = createDefaultProject('proj-roundtrip', 'Studio Chair');
    project.updatedAt = 1735480000123;
    project.camera = {
      target: [0.123456, -1.987654, 0.00004],
      azimuth: 0.78539816,
      polar: 1.04719755,
      distance: 12.345678,
      fov: 45.12349,
    };
    project.environment = {
      presetId: 'warm-sketch',
      backgroundColor: '#faf6f0',
      showGrid: true,
      gridOpacity: 0.333333,
      lightAzimuth: 1.5707963,
      lightElevation: 0.5235987,
      shadowsEnabled: false,
    };
    project.mirror = {
      enabled: true,
      axis: 'y',
      position: [0.11111, -0.00001, 2.22229],
      rotation: [0.33333, 0.44444, 0.55555],
    };
    project.guides.push({
      id: 'guide-1',
      name: 'Extruded Curve',
      type: 'extruded',
      visible: true,
      position: [1.11111, 2.22222, 3.33333],
      rotation: [0, 0.785398, 0],
      scale: [1.55555, 2.66666, 1],
      extrudedCurve: [
        [0, 0, 0],
        [1.23456, 2.34567, -3.45678],
      ],
      extrudedViewDir: [0, 0, -1.00004],
      extrudedDepthSpan: 4.56789,
    });
    project.activeGuideId = 'guide-1';
    project.strokes.push(makeSampleStroke({ guideId: 'guide-1' }));

    const raw = serializeGuratProject(project);
    // Input must remain unmutated.
    expect(project.camera.target[0]).toBe(0.123456);
    expect(project.strokes[0].points[0].position[0]).toBe(1.234567);

    const parsedJson = JSON.parse(raw) as GuratProject;
    expect(parsedJson.schemaVersion).toBe(1);
    expect(parsedJson.app).toBe('gurat');
    expect(parsedJson.updatedAt).toBe(1735480000123);
    expect(Object.is(parsedJson.strokes[0].points[0].position[1], 0)).toBe(true);
    expect(parsedJson.strokes[0].points[0].position).toEqual([1.2346, 0, 3.9877]);
    expect(parsedJson.strokes[0].points[0].tilt).toEqual([0.1235, -0.9877]);
    expect(parsedJson.strokes[0].points[1].normal).toEqual([0.5774, 0.5774, 0.5774]);
    expect(parsedJson.strokes[0].size).toBe(0.1235);
    expect(parsedJson.camera.distance).toBe(12.3457);

    const result = deserializeGuratProject(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.project).toEqual(parsedJson);
  });

  it('guards non-finite numbers during serialization', () => {
    const project = createDefaultProject('proj-nonfinite', 'Bad Numbers');
    project.updatedAt = Number.NaN;
    project.camera.distance = Number.POSITIVE_INFINITY;
    project.camera.target = [Number.NaN, Number.NEGATIVE_INFINITY, 0];
    project.environment.gridOpacity = Number.NaN;
    project.strokes.push(
      makeSampleStroke({
        size: Number.NaN,
        points: [
          {
            position: [Number.POSITIVE_INFINITY, 1, Number.NaN],
            normal: [Number.NaN, 1, 0],
            pressure: Number.NaN,
            tilt: [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
            t: Number.NaN,
          },
        ],
      }),
    );

    const json = serializeGuratProject(project);
    const result = deserializeGuratProject(json);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Number.isFinite(result.project.updatedAt)).toBe(true);
    expect(Number.isFinite(result.project.camera.distance)).toBe(true);
    expect(result.project.camera.distance).toBeGreaterThan(0);
    expect(result.project.camera.target).toEqual([0, 0, 0]);
    expect(result.project.strokes[0].size).toBeGreaterThan(0);
    expect(result.project.strokes[0].points[0].position).toEqual([0, 1, 0]);
    expect(result.project.strokes[0].points[0].pressure).toBe(1);
    expect(result.project.strokes[0].points[0].tilt).toEqual([0, 0]);
    expect(result.project.strokes[0].points[0].t).toBe(0);
  });

  it('tolerates unknown future Phase 2/3 fields and hydrates missing optional fields (Review Focus #5)', () => {
    const futurePayload = JSON.stringify({
      schemaVersion: 1,
      app: 'gurat',
      id: 'proj-future',
      // name, updatedAt, camera, environment, mirror, defaultPlaneMode, guideLock, isolateGuide omitted
      airbreath: { bloom: 0.4, dof: true, filmGrain: 0.1 },
      cameraSequencer: [{ id: 'kf-1', durationMs: 2500 }],
      groups: [
        {
          id: 'g-1',
          // optional fields omitted + future field present
          futureBlendMode: 'multiply',
        },
      ],
      guides: [
        {
          id: 'guide-loft',
          type: 'loft',
          loftTension: 0.72,
          futureMeshRef: 'ref://mesh-1',
        },
        {
          id: 'guide-bent',
          type: 'bent',
          bendAngle: 1.5,
        },
        {
          id: 'guide-imported',
          type: 'imported-mesh',
        },
        {
          id: 'guide-ref',
          type: 'reference-image',
        },
      ],
      strokes: [
        {
          id: 's-1',
          liquifyHistory: [{ op: 'push', radius: 0.4 }],
          material: {
            color: '#00ffaa',
            futureIridescence: 0.8,
          },
          points: [
            { position: [0, 0, 0], futureWeight: 0.5 },
            { position: [1, 0, 0] },
            { position: [2, 0, 0] },
          ],
        },
      ],
    });

    const result = deserializeGuratProject(futurePayload);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const p = result.project;
    expect(p.id).toBe('proj-future');
    expect(p.name).toBe('Untitled Sketch');
    expect(Number.isFinite(p.updatedAt)).toBe(true);
    expect(p.activeGroupId).toBe('g-1');
    expect(p.activeGuideId).toBeNull();
    expect(p.defaultPlaneMode).toBe('ground');
    expect(p.guideLock).toBe(false);
    expect(p.isolateGuide).toBe(false);
    expect(p.camera.fov).toBe(45);
    expect(p.environment.presetId).toBe('paper-white');
    expect(p.mirror.axis).toBe('x');

    expect(p.groups[0]).toEqual({
      id: 'g-1',
      name: 'Group',
      color: '#3b82f6',
      visible: true,
      locked: false,
      parentId: null,
    });
    expect(p.guides.map((g) => g.type)).toEqual([
      'loft',
      'bent',
      'imported-mesh',
      'reference-image',
    ]);
    expect(p.guides[0].scale).toEqual([1, 1, 1]);
    expect(p.strokes[0].groupId).toBe('g-1');
    expect(p.strokes[0].guideId).toBeNull();
    expect(p.strokes[0].brushId).toBe('technical-pen');
    expect(p.strokes[0].material.color).toBe('#00ffaa');
    expect(p.strokes[0].material.mode).toBe('shaded');
    expect(p.strokes[0].material.pattern).toBe('none');
    expect(p.strokes[0].points.map((pt) => pt.t)).toEqual([0, 0.5, 1]);
    expect(p.strokes[0].points[0].normal).toEqual([0, 1, 0]);
    expect(p.strokes[0].points[0].pressure).toBe(1);
    expect(p.strokes[0].points[0].tilt).toEqual([0, 0]);
  });

  it('returns structured errors on invalid, truncated, wrong-app, unsupported-version, and malformed JSON (Review Focus #5)', () => {
    const cases: Array<[string, string]> = [
      ['empty string', ''],
      ['whitespace only', '   \n\t  '],
      ['invalid JSON', 'not json at all'],
      ['truncated JSON', '{"schemaVersion":1,"app":"gurat","id":"p1","groups":['],
      ['array root', '[]'],
      ['null root', 'null'],
      ['number root', '42'],
      [
        'wrong app',
        JSON.stringify({ schemaVersion: 1, app: 'other-app', id: 'p1', groups: [], guides: [], strokes: [] }),
      ],
      [
        'missing app',
        JSON.stringify({ schemaVersion: 1, id: 'p1', groups: [], guides: [], strokes: [] }),
      ],
      [
        'unsupported schemaVersion 99',
        JSON.stringify({ schemaVersion: 99, app: 'gurat', id: 'p1', groups: [], guides: [], strokes: [] }),
      ],
      [
        'unsupported schemaVersion 0',
        JSON.stringify({ schemaVersion: 0, app: 'gurat', id: 'p1', groups: [], guides: [], strokes: [] }),
      ],
      [
        'missing schemaVersion',
        JSON.stringify({ app: 'gurat', id: 'p1', groups: [], guides: [], strokes: [] }),
      ],
      [
        'string schemaVersion',
        JSON.stringify({ schemaVersion: '1', app: 'gurat', id: 'p1', groups: [], guides: [], strokes: [] }),
      ],
      [
        'missing id',
        JSON.stringify({ schemaVersion: 1, app: 'gurat', groups: [], guides: [], strokes: [] }),
      ],
      [
        'missing groups',
        JSON.stringify({ schemaVersion: 1, app: 'gurat', id: 'p1', guides: [], strokes: [] }),
      ],
      [
        'missing guides',
        JSON.stringify({ schemaVersion: 1, app: 'gurat', id: 'p1', groups: [], strokes: [] }),
      ],
      [
        'missing strokes',
        JSON.stringify({ schemaVersion: 1, app: 'gurat', id: 'p1', groups: [], guides: [] }),
      ],
      [
        'non-array strokes',
        JSON.stringify({ schemaVersion: 1, app: 'gurat', id: 'p1', groups: [], guides: [], strokes: {} }),
      ],
      [
        'malformed group entry',
        JSON.stringify({ schemaVersion: 1, app: 'gurat', id: 'p1', groups: [null], guides: [], strokes: [] }),
      ],
      [
        'malformed guide type',
        JSON.stringify({
          schemaVersion: 1,
          app: 'gurat',
          id: 'p1',
          groups: [],
          guides: [{ id: 'g1', type: 'unknown-type' }],
          strokes: [],
        }),
      ],
      [
        'stroke missing points array',
        JSON.stringify({
          schemaVersion: 1,
          app: 'gurat',
          id: 'p1',
          groups: [],
          guides: [],
          strokes: [{ id: 's1' }],
        }),
      ],
      [
        'stroke point with invalid position',
        JSON.stringify({
          schemaVersion: 1,
          app: 'gurat',
          id: 'p1',
          groups: [],
          guides: [],
          strokes: [{ id: 's1', points: [{ position: [0, 1] }] }],
        }),
      ],
      [
        'stroke point with overflowed Infinity (1e400)',
        '{"schemaVersion":1,"app":"gurat","id":"p1","groups":[],"guides":[],"strokes":[{"id":"s1","points":[{"position":[1e400,0,0]}]}]}',
      ],
    ];

    for (const [label, input] of cases) {
      const result = deserializeGuratProject(input);
      expect(result.ok, `expected failure for: ${label}`).toBe(false);
      if (!result.ok) {
        expect(typeof result.error, `expected string error for: ${label}`).toBe('string');
        expect(result.error.length, `expected non-empty error for: ${label}`).toBeGreaterThan(0);
      }
    }
  });
});

describe('ProjectStore', () => {
  let dbCounter = 0;
  let dbName: string;
  let store: ProjectStore;

  beforeEach(() => {
    dbCounter += 1;
    dbName = `gurat-test-db-${dbCounter}`;
    store = new ProjectStore(dbName);
  });

  afterEach(() => {
    store.close();
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
    delete (window as unknown as Record<string, unknown>).showOpenFilePicker;
  });

  it('performs IndexedDB CRUD and sorts listProjects newest-first', async () => {
    const p1 = createDefaultProject('p1', 'Older');
    p1.updatedAt = 1000;
    const p2 = createDefaultProject('p2', 'Newest');
    p2.updatedAt = 3000;
    p2.strokes.push(makeSampleStroke());
    const p3 = createDefaultProject('p3', 'Middle');
    p3.updatedAt = 2000;

    await store.saveProject(p1, 'data:image/png;base64,old');
    await store.saveProject(p2, 'data:image/png;base64,new');
    await store.saveProject(p3);

    const list = await store.listProjects();
    expect(list.map((s) => s.id)).toEqual(['p2', 'p3', 'p1']);
    expect(list[0].thumbnailDataUrl).toBe('data:image/png;base64,new');
    expect(list[1].thumbnailDataUrl).toBeNull();

    // Preserves existing thumbnail when omitted on update, clears on explicit null.
    await store.saveProject({ ...p2, name: 'Newest Updated', updatedAt: 4000 });
    let updatedList = await store.listProjects();
    expect(updatedList[0].name).toBe('Newest Updated');
    expect(updatedList[0].thumbnailDataUrl).toBe('data:image/png;base64,new');

    await store.saveProject({ ...p2, updatedAt: 5000 }, null);
    updatedList = await store.listProjects();
    expect(updatedList[0].thumbnailDataUrl).toBeNull();

    const loaded = await store.loadProject('p2');
    expect(loaded).not.toBeNull();
    expect(loaded?.strokes).toHaveLength(1);
    expect(await store.loadProject('missing-id')).toBeNull();

    // Duplicate creates independent newest copy inheriting thumbnail.
    const dup = await store.duplicateProject('p1');
    expect(dup).not.toBeNull();
    if (!dup) return;
    expect(dup.id).not.toBe('p1');
    expect(dup.name).toBe('Older (Copy)');
    expect(dup.updatedAt).toBeGreaterThan(p1.updatedAt);

    const afterDup = await store.listProjects();
    const dupSummary = afterDup.find((s) => s.id === dup.id);
    expect(dupSummary?.thumbnailDataUrl).toBe('data:image/png;base64,old');
    expect(await store.duplicateProject('missing-id')).toBeNull();

    await store.deleteProject('p3');
    expect(await store.loadProject('p3')).toBeNull();
    expect((await store.listProjects()).map((s) => s.id)).not.toContain('p3');
  });

  it('returns null if an IndexedDB record is corrupted', async () => {
    const p = createDefaultProject('corrupt-1', 'Corrupt');
    await store.saveProject(p);
    store.close();

    // Inject invalid serializedProject directly via IndexedDB.
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('projects', 'readwrite');
        tx.objectStore('projects').put({
          id: 'corrupt-1',
          name: 'Corrupt',
          updatedAt: Date.now(),
          thumbnailDataUrl: null,
          serializedProject: '{broken json',
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      };
      req.onerror = () => reject(req.error);
    });

    const reloaded = new ProjectStore(dbName);
    try {
      expect(await reloaded.loadProject('corrupt-1')).toBeNull();
    } finally {
      reloaded.close();
    }
  });

  it('coalesces rapid scheduleAutoSave calls and persists immediately on flushAutoSave', async () => {
    vi.useFakeTimers();
    const p1 = createDefaultProject('auto-1', 'Draft 1');
    p1.updatedAt = 100;
    const p2 = createDefaultProject('auto-1', 'Draft 2');
    p2.updatedAt = 200;
    const p3 = createDefaultProject('auto-1', 'Draft 3');
    p3.updatedAt = 300;

    const getP1 = vi.fn(() => p1);
    const getP2 = vi.fn(() => p2);
    const getP3 = vi.fn(() => p3);

    store.scheduleAutoSave(getP1, () => null, 1500);
    await vi.advanceTimersByTimeAsync(1000);
    store.scheduleAutoSave(getP2, () => null, 1500);
    await vi.advanceTimersByTimeAsync(1000);
    store.scheduleAutoSave(getP3, () => 'data:image/png;base64,thumb3', 1500);

    expect(getP1).not.toHaveBeenCalled();
    expect(getP2).not.toHaveBeenCalled();
    expect(getP3).not.toHaveBeenCalled();

    // Flush immediately before 1500ms elapses.
    // Advance timers concurrently because fake-indexeddb in jsdom uses setTimeout(0).
    const flushPromise = store.flushAutoSave();
    await vi.advanceTimersByTimeAsync(10);
    await flushPromise;
    expect(getP3).toHaveBeenCalledTimes(1);

    // Advancing past original delay should not re-trigger.
    await vi.advanceTimersByTimeAsync(2000);
    expect(getP3).toHaveBeenCalledTimes(1);

    // cancelPendingAutoSave stops a scheduled save before it fires.
    const p4 = createDefaultProject('auto-1', 'Draft 4');
    const getP4 = vi.fn(() => p4);
    store.scheduleAutoSave(getP4, () => null, 500);
    store.cancelPendingAutoSave();
    await vi.advanceTimersByTimeAsync(1000);
    expect(getP4).not.toHaveBeenCalled();

    // Timer-driven auto-save persists Draft 5 after delayMs elapses.
    const p5 = createDefaultProject('auto-1', 'Draft 5');
    p5.updatedAt = 500;
    const getP5 = vi.fn(() => p5);
    store.scheduleAutoSave(getP5, () => 'data:image/png;base64,thumb5', 500);
    await vi.advanceTimersByTimeAsync(600);
    expect(getP5).toHaveBeenCalledTimes(1);

    vi.useRealTimers();
    await store.flushAutoSave();
    const loaded = await store.loadProject('auto-1');
    expect(loaded?.name).toBe('Draft 5');
  });

  it('rejects flushAutoSave cleanly if getter throws without crashing timer callback', async () => {
    vi.useFakeTimers();
    store.scheduleAutoSave(
      () => {
        throw new Error('boom');
      },
      () => null,
      100,
    );
    await expect(store.flushAutoSave()).rejects.toThrow('boom');
  });

  it('cancels pending auto-save when close() is called', async () => {
    vi.useFakeTimers();
    const getProject = vi.fn(() => createDefaultProject('auto-close', 'Should Not Save'));
    store.scheduleAutoSave(getProject, () => null, 200);
    store.close();
    await vi.advanceTimersByTimeAsync(1000);
    expect(getProject).not.toHaveBeenCalled();
  });

  it('does not trigger an unhandled promise rejection when flushAutoSave fails', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    const proc = (
      globalThis as unknown as {
        process: {
          on(event: 'unhandledRejection', listener: (reason: unknown) => void): void;
          off(event: 'unhandledRejection', listener: (reason: unknown) => void): void;
        };
      }
    ).process;
    proc.on('unhandledRejection', onUnhandled);
    try {
      const quotaError = new DOMException('Quota exceeded', 'QuotaExceededError');
      vi.spyOn(store, 'saveProject').mockRejectedValueOnce(quotaError);
      store.scheduleAutoSave(() => createDefaultProject('quota-1', 'Too Big'), () => null, 1500);

      await expect(store.flushAutoSave()).rejects.toThrow('Quota exceeded');
      // Give the runtime a microtask/macrotask turn to surface any stray rejection.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).toEqual([]);
    } finally {
      proc.off('unhandledRejection', onUnhandled);
    }
  });

  it('retries cleanly after a synchronous indexedDB.open() throw', async () => {
    const openSpy = vi
      .spyOn(indexedDB, 'open')
      .mockImplementationOnce(() => {
        throw new DOMException('Blocked by privacy settings', 'SecurityError');
      });

    await expect(store.listProjects()).rejects.toThrow('Blocked by privacy settings');
    expect(openSpy).toHaveBeenCalledTimes(1);

    openSpy.mockRestore();
    const p = createDefaultProject('retry-1', 'Recovered');
    await store.saveProject(p);
    const loaded = await store.loadProject('retry-1');
    expect(loaded?.name).toBe('Recovered');
  });

  it('skips queued flushAutoSave writes after close() so IndexedDB is not reopened', async () => {
    let releaseFirstSave!: () => void;
    let markFirstSaveStarted!: () => void;
    const firstSaveStarted = new Promise<void>((resolve) => {
      markFirstSaveStarted = resolve;
    });
    const firstSaveBlocked = new Promise<void>((resolve) => {
      releaseFirstSave = resolve;
    });
    const saveSpy = vi
      .spyOn(store, 'saveProject')
      .mockImplementationOnce(() => {
        markFirstSaveStarted();
        return firstSaveBlocked;
      });
    const openSpy = vi.spyOn(indexedDB, 'open');

    store.scheduleAutoSave(() => createDefaultProject('q-1', 'First'), () => null, 1500);
    const flush1 = store.flushAutoSave();

    store.scheduleAutoSave(() => createDefaultProject('q-2', 'Second'), () => null, 1500);
    const flush2 = store.flushAutoSave();

    // Wait until the first save is genuinely in flight, then close before queued q-2 runs.
    await firstSaveStarted;
    store.close();
    releaseFirstSave();
    await Promise.all([flush1, flush2]);

    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(saveSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'q-1' }), null);
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('supports File System Access API save/overwrite/saveAs/open and handles AbortError cleanly', async () => {
    const writes: string[] = [];
    const closeSpy = vi.fn(async () => {});
    const mockHandle = {
      name: 'chair.gurat',
      getFile: vi.fn(async () => ({
        text: async () => serializeGuratProject(createDefaultProject('fs-opened', 'Opened Chair')),
      })),
      createWritable: vi.fn(async () => ({
        write: async (data: string) => {
          writes.push(data);
        },
        close: closeSpy,
      })),
    };
    const showSaveFilePicker = vi.fn(async () => mockHandle);
    const showOpenFilePicker = vi.fn(async () => [mockHandle]);
    Object.assign(window, { showSaveFilePicker, showOpenFilePicker });

    const proj = createDefaultProject('fs-1', 'My Chair');
    expect(await store.saveProjectToDisk(proj)).toBe(true);
    expect(showSaveFilePicker).toHaveBeenCalledTimes(1);
    expect(writes).toHaveLength(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);

    // Second save without saveAs reuses remembered handle (true Ctrl+S overwrite).
    expect(await store.saveProjectToDisk(proj)).toBe(true);
    expect(showSaveFilePicker).toHaveBeenCalledTimes(1);
    expect(writes).toHaveLength(2);

    // saveAs=true prompts picker again.
    expect(await store.saveProjectToDisk(proj, true)).toBe(true);
    expect(showSaveFilePicker).toHaveBeenCalledTimes(2);

    // Deleting project forgets remembered handle.
    await store.deleteProject(proj.id);
    expect(await store.saveProjectToDisk(proj)).toBe(true);
    expect(showSaveFilePicker).toHaveBeenCalledTimes(3);

    // AbortError on save picker returns false without throwing.
    showSaveFilePicker.mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'));
    expect(await store.saveProjectToDisk(createDefaultProject('fs-cancel', 'Cancel'))).toBe(false);

    // Open returns deserialized project and remembers handle for subsequent overwrite.
    const opened = await store.openProjectFromDisk();
    expect(opened?.ok).toBe(true);
    if (opened && opened.ok) {
      const saveCallsBefore = showSaveFilePicker.mock.calls.length;
      expect(await store.saveProjectToDisk(opened.project)).toBe(true);
      expect(showSaveFilePicker).toHaveBeenCalledTimes(saveCallsBefore);
    }

    // AbortError on open picker returns null without throwing.
    showOpenFilePicker.mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'));
    expect(await store.openProjectFromDisk()).toBeNull();

    // Corrupt file returns { ok: false, error } without throwing.
    showOpenFilePicker.mockResolvedValueOnce([
      {
        name: 'broken.gurat',
        getFile: async () => ({ text: async () => '{corrupt' }),
        createWritable: vi.fn(),
      },
    ] as unknown as typeof mockHandle[]);
    const corruptOpened = await store.openProjectFromDisk();
    expect(corruptOpened).not.toBeNull();
    expect(corruptOpened?.ok).toBe(false);

    // Opening a file whose ID already exists in IndexedDB must not clobber the existing handle.
    const existingProj = createDefaultProject('existing-handle-id', 'Local Original');
    await store.saveProject(existingProj);
    const origWrites: string[] = [];
    const origHandle = {
      name: 'original.gurat',
      getFile: vi.fn(),
      createWritable: vi.fn(async () => ({
        write: async (data: string) => {
          origWrites.push(data);
        },
        close: vi.fn(async () => {}),
      })),
    };
    showSaveFilePicker.mockResolvedValueOnce(origHandle);
    expect(await store.saveProjectToDisk(existingProj)).toBe(true);
    expect(origWrites).toHaveLength(1);

    const impWrites: string[] = [];
    const collidingHandle = {
      name: 'imported.gurat',
      getFile: vi.fn(async () => ({
        text: async () => serializeGuratProject(createDefaultProject('existing-handle-id', 'Imported Copy')),
      })),
      createWritable: vi.fn(async () => ({
        write: async (data: string) => {
          impWrites.push(data);
        },
        close: vi.fn(async () => {}),
      })),
    };
    showOpenFilePicker.mockResolvedValueOnce([collidingHandle]);
    const collidingOpened = await store.openProjectFromDisk();
    expect(collidingOpened?.ok).toBe(true);

    // Saving the existing local project must still write to origHandle, not collidingHandle.
    expect(await store.saveProjectToDisk(existingProj)).toBe(true);
    expect(origWrites).toHaveLength(2);
    expect(impWrites).toHaveLength(0);
  });

  it('falls back to sanitized Blob download and file input when FS Access API is unavailable', async () => {
    const createObjectURL = vi.fn(() => 'blob:mock-url');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true });

    let clickedDownload = '';
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickedDownload = this.download;
    });

    const ok = await store.saveProjectToDisk(createDefaultProject('dl-1', 'My: Bad/Name?.gurat'));
    expect(ok).toBe(true);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(clickedDownload.endsWith('.gurat')).toBe(true);
    expect(clickedDownload.endsWith('.gurat.gurat')).toBe(false);
    expect(clickedDownload).not.toMatch(/[<>:"/\\|?*]/);

    // Reserved Windows filename gets prefixed/sanitized safely.
    await store.saveProjectToDisk(createDefaultProject('dl-2', 'CON'));
    expect(clickedDownload).not.toBe('CON.gurat');
    expect(clickedDownload.endsWith('.gurat')).toBe(true);

    // Fallback file open via <input type="file">
    let capturedInput: HTMLInputElement | null = null;
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
      this: HTMLInputElement,
    ) {
      capturedInput = this;
    });

    const openPromise = store.openProjectFromDisk();
    expect(capturedInput).not.toBeNull();
    if (!capturedInput) return;
    const inputEl = capturedInput as HTMLInputElement;
    expect(inputEl.accept).toBe('.gurat,.json');

    const serialized = serializeGuratProject(createDefaultProject('imp-1', 'Imported'));
    const mockFile = { text: async () => serialized };
    Object.defineProperty(inputEl, 'files', { value: [mockFile], configurable: true });
    inputEl.dispatchEvent(new Event('change'));

    const res = await openPromise;
    expect(res?.ok).toBe(true);
    if (res && res.ok) {
      expect(res.project.id).toBe('imp-1');
    }
    expect(document.body.contains(inputEl)).toBe(false);

    // Fallback cancel resolves null and removes input.
    const cancelPromise = store.openProjectFromDisk();
    const cancelInput = capturedInput as HTMLInputElement;
    cancelInput.dispatchEvent(new Event('cancel'));
    expect(await cancelPromise).toBeNull();
    expect(document.body.contains(cancelInput)).toBe(false);
  });
});
