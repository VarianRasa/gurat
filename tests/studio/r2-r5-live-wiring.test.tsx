import { describe, expect, it, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as THREE from 'three';
import { exportSceneToOBJPackage } from '../../src/engine/export/ObjExporter';
import { exportSceneToGLB, type ExtraExportMesh } from '../../src/engine/export/SceneExporter';
import { buildParametricVolumeGeometry } from '../../src/engine/modeling/ParametricVolumeEngine';
import {
  STARTER_ASSET_DEFINITIONS,
  buildAssetDefinitionGeometry,
} from '../../src/engine/assets/AssetLibrary';
import {
  applyDrawingAssist2D,
  buildDrawingGuideSegments2D,
  createDefaultDrawingGuideConfig,
} from '../../src/engine/guides/DrawingGuideEngine';
import { createDefaultEngineSnapshot } from '../../src/engine/core/GuratEngine';
import { useGuratStore } from '../../src/ui/store/useGuratStore';
import { BottomContextDock } from '../../src/ui/components/BottomContextDock';
import { ProjectGalleryModal } from '../../src/ui/components/ProjectGalleryModal';
import {
  createDefaultMaterial,
  type ExtrudedVolumeData,
  type GroupData,
  type MeasurementConfig,
} from '../../src/engine/core/types';

afterEach(() => {
  cleanup();
});

describe('R2-R5 Live Engine, Export & UI Wiring', () => {
  it('R3.4: exports visible parametric 3D volumes and real-scale assets to OBJ+MTL (with unit header) and GLB', async () => {
    const measurement: MeasurementConfig = {
      calibrated: true,
      metersPerWorldUnit: 0.5,
      displayUnit: 'm',
      referenceOrigin: [0, 0, 0],
    };
    const vol: ExtrudedVolumeData = {
      id: 'vol-cafe',
      name: 'Cafe Wall',
      groupId: 'grp-1',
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
          id: 'door-1',
          faceIndex: 0,
          offsetAlongFace: 1.5,
          sillHeightMeters: 0,
          widthMeters: 0.9,
          heightMeters: 2.1,
        },
      ],
      material: { ...createDefaultMaterial(), color: '#e2e8f0' },
    };
    const built = buildParametricVolumeGeometry(vol, measurement);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const volMesh = new THREE.Mesh(built.geometry, new THREE.MeshStandardMaterial());
    const chairDef = STARTER_ASSET_DEFINITIONS[0];
    const chairGeo = buildAssetDefinitionGeometry(chairDef, measurement);
    const chairMesh = new THREE.Mesh(chairGeo, new THREE.MeshStandardMaterial());
    chairMesh.position.set(2, 0, 3);

    const hiddenMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());

    const groups: GroupData[] = [
      { id: 'grp-1', name: 'Architecture', parentId: null, visible: true, locked: false, opacity: 1, color: '#64748b', isReference: false },
      { id: 'grp-hidden', name: 'Hidden Draft', parentId: null, visible: false, locked: false, opacity: 1, color: '#ef4444', isReference: false },
    ];
    const extraMeshes: ExtraExportMesh[] = [
      { name: 'Cafe Wall', groupId: 'grp-1', mesh: volMesh, material: vol.material },
      { name: chairDef.name, groupId: 'grp-1', mesh: chairMesh, material: { ...createDefaultMaterial(), color: chairDef.color || '#9a6b43' } },
      { name: 'Hidden Box', groupId: 'grp-hidden', mesh: hiddenMesh, material: { ...createDefaultMaterial(), color: '#ff0000' } },
    ];

    const pkg = exportSceneToOBJPackage(
      [],
      groups,
      () => undefined,
      [],
      () => undefined,
      'Cafe 4x6',
      extraMeshes,
      'Units: m (1 world unit = 0.5 m)',
    );
    expect(pkg.obj).toContain('# Units: m (1 world unit = 0.5 m)');
    expect(pkg.obj).toContain('o Architecture');
    expect(pkg.obj).not.toContain('Hidden_Draft');
    expect(pkg.materialCount).toBe(2);
    expect(pkg.mtl).toContain('newmtl mat_e2e8f0_shaded');

    const glb = await exportSceneToGLB(
      [],
      groups,
      () => undefined,
      [],
      () => undefined,
      extraMeshes,
    );
    expect(glb.byteLength).toBeGreaterThan(200);
    const magic = new DataView(glb).getUint32(0, true);
    expect(magic).toBe(0x46546c67); // 'glTF'

    built.geometry.dispose();
    chairGeo.dispose();
    hiddenMesh.geometry.dispose();
  });

  it('R2.2: builds cartesian/isometric/perspective guide segments and constrains strokes only when assistedDrawing is enabled', () => {
    const offCfg = createDefaultDrawingGuideConfig();
    expect(buildDrawingGuideSegments2D(offCfg)).toHaveLength(0);

    const isoCfg = {
      ...offCfg,
      gridVisible: true,
      assistedDrawing: false,
      gridMode: 'isometric' as const,
      gridSpacing: 1,
    };
    const isoSegs = buildDrawingGuideSegments2D(isoCfg, 4);
    expect(isoSegs.length).toBeGreaterThan(10);

    // Freehand stays untouched while grid is visible and assistedDrawing is false
    const freePt = applyDrawingAssist2D([0, 0], [1.23, 0.77], isoCfg);
    expect(freePt).toEqual([1.23, 0.77]);

    // Turning on assistedDrawing snaps onto nearest isometric 30/90/150 degree axis
    const snapped = applyDrawingAssist2D([0, 0], [1.23, 0.77], {
      ...isoCfg,
      assistedDrawing: true,
    });
    const angleDeg = (Math.atan2(snapped[1], snapped[0]) * 180) / Math.PI;
    expect(Math.abs(angleDeg - 30)).toBeLessThan(0.5);

    // Perspective 2pt generates horizon + rays from both vanishing points
    const p2Segs = buildDrawingGuideSegments2D(
      { ...offCfg, gridVisible: true, gridMode: 'perspective-2pt', horizonY: 1.5 },
      6,
    );
    expect(p2Segs[0]).toEqual([
      [-6, 1.5],
      [6, 1.5],
    ]);
    expect(p2Segs.length).toBeGreaterThan(20);
  });

  it('R2.3: BottomContextDock exposes Linear Array (6x 0.2m) and Repeat Last Transform controls', () => {
    const duplicateSelectedLinearArray = vi.fn(() => 5);
    const repeatLastTransform = vi.fn(() => true);
    const snap = {
      ...createDefaultEngineSnapshot(),
      selectedStrokeIds: ['stroke-1'],
      hasLastTransform: true,
    };
    useGuratStore.setState({
      engine: {
        duplicateSelectedLinearArray,
        repeatLastTransform,
      } as unknown as ReturnType<typeof useGuratStore.getState>['engine'],
      snapshot: snap,
    });

    render(<BottomContextDock />);

    const repeatBtn = screen.getByRole('button', { name: 'Repeat last transform' });
    expect((repeatBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(repeatBtn);
    expect(repeatLastTransform).toHaveBeenCalledWith(true);

    const arrayBtn = screen.getByRole('button', { name: 'Linear array' });
    fireEvent.click(arrayBtn);

    const countInput = screen.getByLabelText('Array count') as HTMLInputElement;
    const stepInput = screen.getByLabelText('Array spacing meters') as HTMLInputElement;
    expect(countInput.value).toBe('6');
    expect(stepInput.value).toBe('0.2');

    fireEvent.click(screen.getByRole('button', { name: 'Array axis Z' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(duplicateSelectedLinearArray).toHaveBeenCalledWith(6, 0.2, [0, 0, 1]);
  });

  it('R1.1 / R1.9 / R5.1: ProjectGalleryModal supports Trace Image, global revision search, open revision badge jump, and private note copy toggle', () => {
    const onTraceImage = vi.fn();
    const onOpenProjectRevisions = vi.fn();
    const onDuplicateProject = vi.fn();

    render(
      <ProjectGalleryModal
        open={true}
        activeProjectId="p-cafe"
        projects={[
          { id: 'p-cafe', name: 'Renovasi Kedai 4x6', updatedAt: Date.now(), thumbnailDataUrl: null },
          { id: 'p-free', name: 'Sketsa Karakter Bebas', updatedAt: Date.now() - 10_000, thumbnailDataUrl: null },
        ]}
        revisionCountByProject={{ 'p-cafe': 2 }}
        searchableTextByProject={{ 'p-cafe': 'Kopi Nusantara geser meja lantai kayu' }}
        onClose={vi.fn()}
        onNewSketch={vi.fn()}
        onTraceImage={onTraceImage}
        onOpenProject={vi.fn()}
        onOpenProjectRevisions={onOpenProjectRevisions}
        onDuplicateProject={onDuplicateProject}
        onDeleteProject={vi.fn()}
        onImportFile={vi.fn()}
      />,
    );

    // Trace Image quick button
    fireEvent.click(screen.getByRole('button', { name: /Trace Image/i }));
    expect(onTraceImage).toHaveBeenCalledTimes(1);

    // Open revision badge jumps directly into project revisions
    const badge = screen.getByRole('button', { name: /2 open revisions on Renovasi Kedai 4x6/i });
    fireEvent.click(badge);
    expect(onOpenProjectRevisions).toHaveBeenCalledWith('p-cafe');

    // Duplicate defaults to NOT copying private notes; checkbox enables it explicitly
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate Renovasi Kedai 4x6' }));
    expect(onDuplicateProject).toHaveBeenLastCalledWith('p-cafe');

    fireEvent.click(screen.getByLabelText(/Copy notes on duplicate/i));
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate Renovasi Kedai 4x6' }));
    expect(onDuplicateProject).toHaveBeenLastCalledWith('p-cafe', true);

    // Global search matches private revision text ("geser meja")
    const searchInput = screen.getByLabelText('Search projects and revisions');
    fireEvent.change(searchInput, { target: { value: 'geser meja' } });
    expect(screen.getByText('Renovasi Kedai 4x6')).toBeTruthy();
    expect(screen.queryByText('Sketsa Karakter Bebas')).toBeNull();

    // Clear search and test Open Revisions filter
    fireEvent.change(searchInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /^Open Revisions$/i }));
    expect(screen.getByText('Renovasi Kedai 4x6')).toBeTruthy();
    expect(screen.queryByText('Sketsa Karakter Bebas')).toBeNull();
  });
});
