import 'fake-indexeddb/auto';
import { describe, expect, it, afterEach } from 'vitest';
import {
  createDefaultMaterial,
  createDefaultProject,
  type GuratProject,
} from '../../src/engine/core/types';
import {
  deserializeGuratProject,
  serializeGuratProject,
} from '../../src/storage/GuratSerializer';
import { ProjectStore, isQuotaExceededError } from '../../src/storage/ProjectStore';
import {
  createEmptyPrivateWorkspace,
  createTemplatePagesForProject,
  exportRevisionsToCsv,
  exportWorkspaceToMarkdown,
} from '../../src/storage/PrivateStudioStore';
import {
  MAX_PUBLIC_ARTWORK_BYTES,
  buildPublicArtworkProjection,
} from '../../src/storage/ProjectProjection';
import { validateProjectPayloadJson } from '../../functions/api/_lib/community';

const SYNTH_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mOYO3fuPwAGhQLG+1pK9QAAAABJRU5ErkJggg==';

describe('R0: Reliability, Named Versions, .gurat v4 Contract & Private/Public Isolation', () => {
  const stores: ProjectStore[] = [];

  afterEach(() => {
    for (const s of stores) s.close();
    stores.length = 0;
  });

  it('0.2: writes atomic last-valid auto-backup + named versions and restores versions as safe copies', async () => {
    const store = new ProjectStore(`gurat-r0-test-${Date.now()}-${Math.random()}`);
    stores.push(store);

    const project = createDefaultProject('proj-cafe-1', 'Kedai 4x6 m');
    await store.saveProject(project, SYNTH_PNG);

    // Atomic last-valid auto-backup must exist immediately after saveProject
    const autoBackup = await store.loadLastValidBackup('proj-cafe-1');
    expect(autoBackup).not.toBeNull();
    expect(autoBackup!.name).toBe('Kedai 4x6 m');

    // Named snapshot v1 before further edits
    const ver1 = await store.createNamedVersion(project, 'Denah Awal', SYNTH_PNG);
    expect(ver1.isAutoBackup).toBe(false);

    // Mutate project and save again
    project.name = 'Kedai 4x6 m Revisi 2';
    await store.saveProject(project, SYNTH_PNG);

    const versions = await store.listProjectVersions('proj-cafe-1');
    expect(versions.some((v) => v.id === ver1.id)).toBe(true);
    expect(versions.some((v) => v.isAutoBackup)).toBe(true);

    // Restoring ver1 opens a brand-new copy without overwriting the active project
    const restoredCopy = await store.restoreVersionAsCopy(ver1.id);
    expect(restoredCopy).not.toBeNull();
    expect(restoredCopy!.id).not.toBe('proj-cafe-1');
    expect(restoredCopy!.name).toContain('Denah Awal');

    const originalStillIntact = await store.loadProject('proj-cafe-1');
    expect(originalStillIntact!.name).toBe('Kedai 4x6 m Revisi 2');

    // Quota error classifier works cleanly
    const quotaErr = Object.assign(new Error('Storage quota exceeded'), { name: 'QuotaExceededError' });
    expect(isQuotaExceededError(quotaErr)).toBe(true);
    expect(isQuotaExceededError(new Error('Other'))).toBe(false);
  });

  it('0.3: preserves v1-v3 compatibility, writes .gurat v4 when studio fields exist, and safely rejects unknown versions', () => {
    const legacy = createDefaultProject('proj-v3', 'Legacy Sketch');
    const v3Json = serializeGuratProject(legacy);
    expect(JSON.parse(v3Json).schemaVersion).toBe(3);
    const parsedLegacy = deserializeGuratProject(v3Json);
    expect(parsedLegacy.ok).toBe(true);
    if (parsedLegacy.ok) {
      expect(parsedLegacy.project.measurement).toBeUndefined();
      expect(parsedLegacy.project.annotations).toBeUndefined();
    }

    // Adding v4 studio measurement/annotations/volumes upgrades cleanly to schemaVersion 4
    const studioProject: GuratProject = {
      ...createDefaultProject('proj-v4', 'Kedai 4x6 m Studio'),
      measurement: {
        calibrated: true,
        metersPerWorldUnit: 0.5,
        displayUnit: 'cm',
        referenceOrigin: [0, 0, 0],
      },
      annotations: [
        {
          id: 'dim-1',
          kind: 'linear',
          points: [
            [0, 0, 0],
            [8, 0, 0],
          ],
          canvasId: null,
          groupId: 'group-1',
          labelOffset: [0, 0.25, 0],
        },
      ],
      volumes: [
        {
          id: 'vol-1',
          name: 'Dinding Kedai',
          groupId: 'group-1',
          planeOrigin: [0, 0, 0],
          planeNormal: [0, 1, 0],
          planeTangent: [1, 0, 0],
          contour: [
            [0, 0],
            [8, 0],
            [8, 12],
            [0, 12],
          ],
          heightMeters: 3,
          wallThicknessMeters: 0.15,
          offsetDirection: 'inward',
          openings: [
            {
              id: 'open-1',
              faceIndex: 0,
              offsetAlongFace: 1.2,
              sillHeightMeters: 0,
              widthMeters: 0.9,
              heightMeters: 2.1,
            },
          ],
          material: createDefaultMaterial(),
        },
      ],
      storyboardShots: [
        {
          id: 'shot-1',
          name: 'Shot 1 - Masuk',
          bookmarkId: null,
          startFrame: 0,
          endFrame: 29,
          transition: 'cut',
        },
      ],
      audioMarkers: [{ id: 'mk-1', frame: 12, label: 'Beat 1' }],
    };

    const v4Json = serializeGuratProject(studioProject);
    expect(JSON.parse(v4Json).schemaVersion).toBe(4);
    const parsedV4 = deserializeGuratProject(v4Json);
    expect(parsedV4.ok).toBe(true);
    if (parsedV4.ok) {
      expect(parsedV4.project.measurement?.metersPerWorldUnit).toBeCloseTo(0.5, 4);
      expect(parsedV4.project.measurement?.displayUnit).toBe('cm');
      expect(parsedV4.project.annotations).toHaveLength(1);
      expect(parsedV4.project.volumes?.[0].heightMeters).toBe(3);
      expect(parsedV4.project.volumes?.[0].openings[0].widthMeters).toBeCloseTo(0.9, 4);
      expect(parsedV4.project.storyboardShots?.[0].name).toBe('Shot 1 - Masuk');
      expect(parsedV4.project.audioMarkers?.[0].label).toBe('Beat 1');
    }

    // Reject unknown future schema version safely
    const futureBad = deserializeGuratProject(
      JSON.stringify({ ...JSON.parse(v4Json), schemaVersion: 99 }),
    );
    expect(futureBad.ok).toBe(false);
    if (!futureBad.ok) {
      expect(futureBad.error).toMatch(/Unsupported schemaVersion/i);
    }
  });

  it('0.4: isolates private studio workspace from public projection & community API and supports full local backup restore', async () => {
    const store = new ProjectStore(`gurat-r0-priv-${Date.now()}-${Math.random()}`);
    stores.push(store);

    const project = createDefaultProject('proj-secret', 'Renovasi Klien Rahasia');
    project.guides.push({
      id: 'guide-photo-1',
      name: 'Foto Privat Rumah Klien',
      type: 'reference-image',
      visible: true,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      referenceImageDataUrl: SYNTH_PNG,
      referenceAspect: 1,
      referenceOpacity: 0.7,
    });
    project.referenceSwatches = [
      { id: 'sw-1', name: 'Sample Privat', imageDataUrl: SYNTH_PNG, aspect: 1, kind: 'reference' },
    ];
    project.customBrushes = [
      {
        id: 'custom-sub-only',
        name: 'Locked Brush',
        category: 'custom',
        builder: 'ribbon',
        grainTextureId: 'solid',
        defaultMaterialMode: 'shaded',
        defaultSize: 0.05,
        defaultOpacity: 1,
        taperStart: 0.1,
        taperEnd: 0.1,
        pressureSizeInfluence: 0.5,
        pressureOpacityInfluence: 0.1,
        isBuiltIn: false,
        lockedSource: true,
      },
    ];
    await store.saveProject(project, SYNTH_PNG);

    // Save private notes, material decision cards, and workspace pages separately in studio-private store
    const ws = createEmptyPrivateWorkspace(project.id);
    ws.clientName = 'PT Klien Privat';
    ws.revisions.push({
      id: 'rev-1',
      projectId: project.id,
      title: 'Geser meja 30 cm ke kiri',
      status: 'open',
      priority: 'high',
      dueDate: '2027-01-15',
      tags: ['interior'],
      client: 'PT Klien Privat',
      cameraProjection: 'orthographic',
      target: { kind: 'frame', frameIndex: 5 },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    ws.materialCards.push({
      id: 'mat-1',
      projectId: project.id,
      zone: 'floor',
      name: 'Kayu Jati Grade A',
      status: 'approved',
      fillIds: [],
      reason: 'Harga terbaik dari vendor lokal Rp 450.000/m2',
      price: 450000,
      priceUnit: 'IDR/m2',
      updatedAt: Date.now(),
    });
    ws.pages = createTemplatePagesForProject(project.id, 'interior');
    await store.savePrivateWorkspace(ws);

    // Public projection must NEVER leak private data, tracing photos, swatches, or locked brushes
    const projection = buildPublicArtworkProjection(project, {
      stripLockedBrushes: true,
    });
    expect(projection.withinByteLimit).toBe(true);
    expect(projection.strippedReferenceGuides).toBe(1);
    expect(projection.strippedReferenceSwatches).toBe(1);
    expect(projection.strippedLockedBrushes).toBe(1);
    expect(projection.serializedJson).not.toContain('PT Klien Privat');
    expect(projection.serializedJson).not.toContain('Geser meja');
    expect(projection.serializedJson).not.toContain('Kayu Jati');

    // Community API validator accepts clean public projection and rejects leaked private keys
    const apiOk = validateProjectPayloadJson(projection.serializedJson, MAX_PUBLIC_ARTWORK_BYTES);
    expect(apiOk.ok).toBe(true);

    const leakedJson = JSON.stringify({
      ...JSON.parse(projection.serializedJson),
      revisions: ws.revisions,
    });
    const apiRejected = validateProjectPayloadJson(leakedJson, MAX_PUBLIC_ARTWORK_BYTES);
    expect(apiRejected.ok).toBe(false);

    // Explicit full local backup includes private workspace and restores into a NEW project ID cleanly
    const backupJson = await store.exportFullLocalBackup(project.id);
    expect(backupJson).not.toBeNull();
    const imported = await store.importFullLocalBackup(backupJson!);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.project.id).not.toBe(project.id);
      const restoredWs = await store.loadPrivateWorkspace(imported.project.id);
      expect(restoredWs.clientName).toBe('PT Klien Privat');
      expect(restoredWs.revisions[0].title).toBe('Geser meja 30 cm ke kiri');
      expect(restoredWs.revisions[0].projectId).toBe(imported.project.id);
      expect(restoredWs.materialCards[0].price).toBe(450000);
      expect(restoredWs.pages.length).toBeGreaterThanOrEqual(2);
    }

    // Markdown & CSV export helpers produce structured readable output
    const md = exportWorkspaceToMarkdown(project.name, ws);
    expect(md).toContain('Geser meja 30 cm ke kiri');
    expect(md).toContain('Kayu Jati Grade A');
    const csv = exportRevisionsToCsv(ws.revisions);
    expect(csv).toContain('"Geser meja 30 cm ke kiri"');
  });
});
