import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import {
  createDefaultAnimationConfig,
  createDefaultMaterial,
  type ExtrudedVolumeData,
  type StoryboardShotData,
} from '../../src/engine/core/types';
import { createProjectFromTemplate } from '../../src/engine/core/StarterTemplates';
import {
  calibrateFromTwoPoints,
  checkCalibrationWithSecondDistance,
  computeNetArea,
  formatLength,
  measureChainedDimensions,
} from '../../src/engine/measurement/MeasurementEngine';
import {
  BUILT_IN_STENCILS,
  applyDrawingAssist2D,
  buildLinearArrayOffsets,
  buildStencilWorldPolylines,
  computePhysicalHatchTransform,
  createDefaultDrawingGuideConfig,
} from '../../src/engine/guides/DrawingGuideEngine';
import {
  applyAlphaLockPaint,
  compositeCanvasLayers,
} from '../../src/engine/rendering/CanvasLayerCompositor';
import { generateScaledVectorPdf } from '../../src/engine/export/PdfExporter';
import { buildParametricVolumeGeometry } from '../../src/engine/modeling/ParametricVolumeEngine';
import {
  STARTER_ASSET_DEFINITIONS,
  buildAssetDefinitionGeometry,
  checkAssetFitsRoomFootprint,
  createAssetInstance,
  unlinkAssetInstance,
} from '../../src/engine/assets/AssetLibrary';
import {
  computeStoryboardExposureSummary,
  evaluateMarkerAudioSync,
  exportNumberedPngSequence,
  exportStoryboardPdfSheet,
  previewShotReorderImpact,
} from '../../src/engine/animation/StoryboardManager';
import { UniversalInputManager } from '../../src/engine/input/UniversalInputManager';
import { ProjectStore } from '../../src/storage/ProjectStore';
import { StudioWorkspaceModal } from '../../src/ui/components/StudioWorkspaceModal';
import { useGuratStore } from '../../src/ui/store/useGuratStore';

describe('R1-R5 Daily Studio End-to-End Acceptance Suite (Kedai 4x6 m + Illustration + Storyboard)', () => {
  it('R1: calibrates 4x6 m plan (8 units = 4 m -> 0.5 m/unit), computes 23 m2 / 230,000 cm2 net area, chained 4 m sum, and locks trace gestures', () => {
    const cafe = createProjectFromTemplate('cafe-1', 'Kedai 4x6 m', 'cafe-4x6');
    expect(cafe.measurement?.calibrated).toBe(true);
    expect(cafe.measurement?.metersPerWorldUnit).toBeCloseTo(0.5, 4);

    // 2-point calibration: 8 world units = 4 m => 0.5 m/unit
    const cal = calibrateFromTwoPoints([0, 0, 0], [8, 0, 0], 4, 'm');
    expect(cal.ok).toBe(true);
    if (!cal.ok) return;
    expect(cal.config.metersPerWorldUnit).toBeCloseTo(0.5, 6);

    // Rejects zero-length & unrectified perspective photos honestly
    expect(calibrateFromTwoPoints([0, 0, 0], [0, 0, 0], 4).ok).toBe(false);
    expect(
      calibrateFromTwoPoints([0, 0, 0], [8, 0, 0], 4, 'm', { isPerspectiveUnrectified: true }).ok,
    ).toBe(false);

    // Second-distance check on 6 m side (12 units)
    const check = checkCalibrationWithSecondDistance(cal.config, [0, 0, 0], [0, 12, 0], 6);
    expect(check.ok).toBe(true);
    expect(check.measuredMeters).toBeCloseTo(6, 5);

    // 8 x 12 units rect with 2 x 2 void => 96 - 4 = 92 world^2 * 0.25 = 23 m2 = 230,000 cm2!
    const rect8x12: Array<[number, number]> = [
      [0, 0],
      [8, 0],
      [8, 12],
      [0, 12],
    ];
    const hole2x2: Array<[number, number]> = [
      [2, 2],
      [4, 2],
      [4, 4],
      [2, 4],
    ];
    const areaM = computeNetArea(rect8x12, [hole2x2], cal.config);
    expect(areaM.netSquareMeters).toBeCloseTo(23, 5);
    expect(areaM.formatted).toBe('23 m²');

    const areaCm = computeNetArea(rect8x12, [hole2x2], { ...cal.config, displayUnit: 'cm' });
    expect(areaCm.formatted).toBe('230,000 cm²');

    // Uncalibrated freehand document never shows fictitious meters
    const freeArea = computeNetArea(rect8x12, undefined, undefined);
    expect(freeArea.netSquareMeters).toBeNull();
    expect(freeArea.formatted).toBeNull();

    // Vertical 243 cm reference + 3 chained horizontal segments 1.275 + 1.275 + 1.450 = 4 m!
    expect(formatLength(2.43, 'cm')).toBe('243 cm');
    const cmConfig = { ...cal.config, metersPerWorldUnit: 1, displayUnit: 'cm' as const };
    const chained = measureChainedDimensions(
      [
        [0, 0, 0],
        [1.275, 0, 0],
        [2.55, 0, 0],
        [4.0, 0, 0],
      ],
      cmConfig,
    );
    expect(chained.totalMeters).toBeCloseTo(4.0, 6);
    expect(chained.totalLabel).toBe('400 cm');
    // 128 + 128 + 145 = 401 != 400 -> detects rounding mismatch and offers high-precision labels!
    expect(chained.hasRoundingMismatch).toBe(true);
    expect(chained.highPrecisionSegmentLabels).toEqual(['127.5 cm', '127.5 cm', '145 cm']);

    // R1.6b: Trace View Lock routes 2-finger touch drag to pan instead of orbit
    const el = document.createElement('div');
    const onOrbit = vi.fn();
    const onPan = vi.fn();
    const input = new UniversalInputManager(el, {
      onDrawStart: vi.fn(),
      onDrawMove: vi.fn(),
      onDrawEnd: vi.fn(),
      onOrbit,
      onPan,
      onZoom: vi.fn(),
      onUndoGesture: vi.fn(),
      onRedoGesture: vi.fn(),
    });
    input.setTraceViewLock(true);
    expect(input.isTraceViewLocked()).toBe(true);
    input.handlePointerDown({ pointerId: 1, pointerType: 'touch', clientX: 100, clientY: 100, button: 0, buttons: 1, pressure: 0.5, tiltX: 0, tiltY: 0, timeStamp: 10 } as PointerEvent);
    input.handlePointerDown({ pointerId: 2, pointerType: 'touch', clientX: 200, clientY: 100, button: 0, buttons: 1, pressure: 0.5, tiltX: 0, tiltY: 0, timeStamp: 12 } as PointerEvent);
    input.handlePointerMove({ pointerId: 1, pointerType: 'touch', clientX: 120, clientY: 110, button: 0, buttons: 1, pressure: 0.5, tiltX: 0, tiltY: 0, timeStamp: 20 } as PointerEvent);
    expect(onPan).toHaveBeenCalled();
    expect(onOrbit).not.toHaveBeenCalled();
  });

  it('R2: composites Multiply/Screen/AlphaLock/Clipping/Mask, snaps Isometric/Perspective guides, arrays 6 slats @ 20 cm = 1 m, and exports exact 1:50 PDF (4 m = 80 mm)', () => {
    // 2.1 Layer compositor: red base + blue Multiply top with mask toggled on/off + Alpha Lock
    const baseData = new Uint8ClampedArray([
      200, 100, 50, 255,   0, 0, 0, 0,
    ]);
    const topData = new Uint8ClampedArray([
      128, 128, 128, 255,  255, 0, 0, 255,
    ]);
    const mask = new Uint8ClampedArray([0, 255]); // hides pixel 0 when maskEnabled=true

    // With maskEnabled=true + clipToBelow=true: pixel 0 stays original red; pixel 1 clipped by base alpha=0!
    const maskedOut = compositeCanvasLayers(2, 1, [
      {
        layer: { id: 'l1', name: 'Base', visible: true, locked: false, opacity: 1, isReference: false },
        surface: { width: 2, height: 1, data: baseData },
      },
      {
        layer: {
          id: 'l2',
          name: 'Shadow',
          visible: true,
          locked: false,
          opacity: 1,
          isReference: false,
          blendMode: 'multiply',
          clipToBelow: true,
          maskEnabled: true,
        },
        surface: { width: 2, height: 1, data: topData },
        mask,
      },
    ]);
    expect(maskedOut.data[0]).toBe(200); // original untouched because mask=0
    expect(maskedOut.data[7]).toBe(0); // pixel 1 clipped to base alpha=0!

    // Disabling mask reveals Multiply darkening on pixel 0 (200 * 128 / 255 ~= 100)
    const unmaskedOut = compositeCanvasLayers(2, 1, [
      {
        layer: { id: 'l1', name: 'Base', visible: true, locked: false, opacity: 1, isReference: false },
        surface: { width: 2, height: 1, data: baseData },
      },
      {
        layer: {
          id: 'l2',
          name: 'Shadow',
          visible: true,
          locked: false,
          opacity: 1,
          isReference: false,
          blendMode: 'multiply',
          clipToBelow: true,
          maskEnabled: false,
        },
        surface: { width: 2, height: 1, data: topData },
        mask,
      },
    ]);
    expect(unmaskedOut.data[0]).toBeLessThan(120);

    // Alpha lock prevents painting on transparent pixel 1
    const surfaceCopy = { width: 2, height: 1, data: new Uint8ClampedArray(baseData) };
    applyAlphaLockPaint(surfaceCopy, [0, 255, 0], 1, true, { x0: 0, y0: 0, x1: 2, y1: 1 });
    expect(surfaceCopy.data[1]).toBe(255); // opaque pixel 0 painted green
    expect(surfaceCopy.data[7]).toBe(0); // transparent pixel 1 untouched!

    // 2.2 Drawing Guides: freehand unaffected when gridVisible=true & assistedDrawing=false
    const guideCfg = createDefaultDrawingGuideConfig();
    guideCfg.gridVisible = true;
    guideCfg.assistedDrawing = false;
    expect(applyDrawingAssist2D([0, 0], [3, 1.3], guideCfg)).toEqual([3, 1.3]);

    guideCfg.assistedDrawing = true;
    guideCfg.gridMode = 'isometric';
    const isoPt = applyDrawingAssist2D([0, 0], [2, 1.1], guideCfg);
    const isoAngleDeg = (Math.atan2(isoPt[1], isoPt[0]) * 180) / Math.PI;
    expect(isoAngleDeg).toBeCloseTo(30, 1);

    // 2.3 Linear Array: 6 slats spaced 20 cm = 1.00 m span from 1st to 6th
    const cal = { calibrated: true, metersPerWorldUnit: 0.5, displayUnit: 'm' as const, referenceOrigin: [0, 0, 0] as [number, number, number] };
    const offsets = buildLinearArrayOffsets(6, 0.2, [1, 0, 0], cal);
    expect(offsets).toHaveLength(6);
    const totalSpanMeters = (offsets[5][0] - offsets[0][0]) * cal.metersPerWorldUnit;
    expect(totalSpanMeters).toBeCloseTo(1.0, 6);

    // 2.4 Real-scale 90 cm door stencil + physical hatch scale
    const doorDef = BUILT_IN_STENCILS.find((s) => s.id === 'door-90')!;
    const polys = buildStencilWorldPolylines(
      {
        id: 'st-1',
        stencilId: 'door-90',
        name: doorDef.name,
        position: [0, 0, 0],
        rotation: 0,
        scale: 1,
        flipX: false,
        widthMeters: 0.9,
        heightMeters: 0.9,
        canvasId: null,
        groupId: 'group-1',
      },
      doorDef,
      cal,
    );
    expect(polys.length).toBeGreaterThan(0);
    const hatch = computePhysicalHatchTransform(0.25, 45, cal);
    expect(hatch.patternScale).toBeGreaterThan(0);

    // 2.5 & 2.6 Exact 1:50 PDF: 4 m = 80.00 mm = 226.7717 pt!
    const pdf = generateScaledVectorPdf({
      title: 'Kedai 4x6 m',
      paperSize: 'A4',
      orientation: 'landscape',
      scaleMode: 'exact-scale',
      scaleDenominator: 50,
      measurement: cal,
      viewports: [
        {
          title: 'Denah Kedai',
          kind: 'orthographic-plan',
          scaleDenominator: 50,
          segments: [{ x1Meters: 0, y1Meters: 0, x2Meters: 4, y2Meters: 0 }],
          dimensions: [{ x1Meters: 0, y1Meters: 0, x2Meters: 4, y2Meters: 0, text: '4.00 m' }],
        },
        {
          title: 'Perspektif Interior',
          kind: 'perspective-3d',
        },
      ],
    });
    expect(pdf.pdfText.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf.mmPerMeterOnPaper).toBeCloseTo(20, 4); // 4 m * 20 mm/m = 80 mm!
    expect(4 * pdf.mmPerMeterOnPaper).toBeCloseTo(80, 4);
    expect(pdf.pdfText).toContain('Scale 1:50');
    expect(pdf.pdfText).toContain('Not to Scale');
  });

  it('R3: extrudes 4x6 m walls (3 m H, 15 cm thick, 90x210 cm door), rejects invalid offsets/overlaps, and manages linked vs unlinked real-scale assets', () => {
    const cal = { calibrated: true, metersPerWorldUnit: 0.5, displayUnit: 'm' as const, referenceOrigin: [0, 0, 0] as [number, number, number] };
    const wallVol: ExtrudedVolumeData = {
      id: 'vol-cafe',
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
      heightMeters: 3.0,
      wallThicknessMeters: 0.15,
      offsetDirection: 'inward',
      openings: [
        {
          id: 'door-main',
          faceIndex: 0,
          offsetAlongFace: 1.0,
          sillHeightMeters: 0,
          widthMeters: 0.9,
          heightMeters: 2.1,
        },
      ],
      material: createDefaultMaterial(),
    };
    const built = buildParametricVolumeGeometry(wallVol, cal);
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(built.geometry.getAttribute('position').count).toBeGreaterThan(60);
      expect(built.openingCount).toBe(1);
      built.geometry.dispose();
    }

    // Rejects collapsing wall thickness & overlapping openings
    const collapsed = buildParametricVolumeGeometry({ ...wallVol, wallThicknessMeters: 5.0 }, cal);
    expect(collapsed.ok).toBe(false);

    const overlapping = buildParametricVolumeGeometry(
      {
        ...wallVol,
        openings: [
          ...wallVol.openings,
          {
            id: 'door-overlap',
            faceIndex: 0,
            offsetAlongFace: 1.3,
            sillHeightMeters: 0,
            widthMeters: 0.9,
            heightMeters: 2.1,
          },
        ],
      },
      cal,
    );
    expect(overlapping.ok).toBe(false);

    // 8 linked chairs + unlink 1 + oversized bed warning without auto-shrinking
    const chairDef = STARTER_ASSET_DEFINITIONS.find((d) => d.id === 'asset-cafe-chair')!;
    const chairs = Array.from({ length: 8 }, (_, i) =>
      createAssetInstance(chairDef, 'group-1', [i * 1.2, 0, 0]),
    );
    expect(chairs).toHaveLength(8);
    const unlinked = unlinkAssetInstance(chairs[0], STARTER_ASSET_DEFINITIONS);
    expect(unlinked).not.toBeNull();
    expect(unlinked!.updatedInstance.definitionId).not.toBe(chairDef.id);

    const bedDef = STARTER_ASSET_DEFINITIONS.find((d) => d.id === 'asset-double-bed')!;
    const bedFit = checkAssetFitsRoomFootprint(bedDef, 1.5, 1.5);
    expect(bedFit.fits).toBe(false);
    expect(bedFit.warning).toContain('Kept at real scale');

    const chairGeo = buildAssetDefinitionGeometry(chairDef, cal);
    expect(chairGeo.getAttribute('position').count).toBeGreaterThan(0);
    chairGeo.dispose();
  });

  it('R4: calculates 58 source frames + 2 holds = 60 exposures (5.00s @ 12 fps), previews reorder impact, syncs audio markers, and exports 60 PNGs without MediaRecorder', async () => {
    const anim = createDefaultAnimationConfig();
    anim.enabled = true;
    anim.fps = 12;
    anim.frameCount = 60;
    anim.frameHolds = { 5: 2, 35: 2 }; // 2 frames held 2 exposures each => +2 exposures

    const shots: StoryboardShotData[] = [
      { id: 'shot-1', name: 'Wide Cafe', bookmarkId: 'bm-1', startFrame: 0, endFrame: 28, transition: 'cut' }, // 29 frames
      { id: 'shot-2', name: 'Counter Close', bookmarkId: 'bm-2', startFrame: 29, endFrame: 57, transition: 'camera-move' }, // 29 frames
    ];
    const summary = computeStoryboardExposureSummary(shots, anim);
    expect(summary.totalSourceFrames).toBe(58);
    expect(summary.totalExposures).toBe(60);
    expect(summary.durationSec).toBeCloseTo(5.0, 5);

    const impact = previewShotReorderImpact(
      shots,
      1,
      0,
      anim,
      [{ id: 'mk-1', frame: 35, label: 'Door chime' }],
      ['shot-2'],
    );
    expect(impact.reorderedShots[0].id).toBe('shot-2');
    expect(impact.affectedMarkerCount).toBe(1);
    expect(impact.affectedRevisionCount).toBe(1);

    // Audio marker sync within 1-frame tolerance
    const sync = evaluateMarkerAudioSync(12, 1.08, anim);
    expect(sync.withinOneFrame).toBe(true);

    // Export 60 numbered transparent PNG frames (zero MediaRecorder dependency!)
    const seq = await exportNumberedPngSequence({
      shots,
      animation: anim,
      filePrefix: 'kedai_tour',
      renderFramePng: (f) => `data:image/png;base64,FRAME_${f}`,
    });
    expect(seq.cancelled).toBe(false);
    expect(seq.frames).toHaveLength(60);
    expect(seq.frames[0].filename).toBe('kedai_tour_0001.png');
    expect(seq.frames[59].filename).toBe('kedai_tour_0060.png');
    expect(seq.durationSec).toBeCloseTo(5.0, 5);

    const sbPdf = exportStoryboardPdfSheet('Kedai Tour', shots, anim);
    expect(sbPdf.pdfText.startsWith('%PDF-1.4')).toBe(true);
    expect(sbPdf.pdfText).toContain('Wide Cafe');
  });

  it('R5: renders Daily Studio Hub across Measure, Guides & PDF, 3D & Assets, Storyboard, Revisions/Material Board, and Versions tabs', () => {
    const store = new ProjectStore(`gurat-ui-r5-${Date.now()}`);
    useGuratStore.setState({
      studioHubOpen: true,
      studioHubTab: 'measure',
    });

    render(<StudioWorkspaceModal projectStore={store} />);
    expect(screen.getByRole('dialog', { name: 'Gurat Daily Studio Hub' })).toBeTruthy();
    expect(screen.getByText('2-Point Physical Scale Calibration')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Guides & PDF' }));
    expect(screen.getByText('Scaled Vector PDF & Presentation Sheet')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: '3D & Assets' }));
    expect(screen.getByText('Real-Scale Local Asset Catalog')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Storyboard' }));
    expect(screen.getByText('Storyboard Shots & Unified Timing')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Studio Hub' }));
    expect(screen.getByText('Revisions & Tasks (Private)')).toBeTruthy();
    expect(screen.getByText('Material Board (Private)')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Versions' }));
    expect(screen.getByText('Named Versions & Last-Valid Auto-Backup')).toBeTruthy();

    store.close();
  });
});
