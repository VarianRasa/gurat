import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  createDefaultMaterial,
  type ExtrudedVolumeData,
  type MeasurementConfig,
} from '../../../src/engine/core/types';
import { STARTER_ASSET_DEFINITIONS } from '../../../src/engine/assets/AssetLibrary';
import { AssetPlacementController } from '../../../src/engine/assets/AssetPlacementController';
import {
  MAX_PUSH_PULL_HEIGHT_METERS,
  MIN_PUSH_PULL_HEIGHT_METERS,
  VolumePushPullController,
  computePushPullHeightDelta,
} from '../../../src/engine/modeling/VolumePushPullController';
import { CanvasMeasureController } from '../../../src/engine/tools/CanvasMeasureController';
import { CanvasMeasureHud } from '../../../src/ui/components/CanvasMeasureHud';

afterEach(() => {
  cleanup();
});

function createSampleVolume(overrides?: Partial<ExtrudedVolumeData>): ExtrudedVolumeData {
  return {
    id: 'vol-cafe-shell',
    name: 'Cafe Walls',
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
    openings: [],
    material: createDefaultMaterial(),
    ...overrides,
  };
}

describe('CanvasMeasureController', () => {
  it('computes exact 3D Euclidean 2-point calibration distance and builds/disposes Three.js overlay', () => {
    const controller = new CanvasMeasureController();
    expect(controller.root.name).toBe('gurat-measure-overlay');
    expect(controller.root.visible).toBe(false);

    controller.setMode('calibrate');
    expect(controller.root.visible).toBe(true);
    expect(controller.getState().awaitingInput).toBe(false);

    // Point A
    const afterA = controller.pickPoint([0, 0, 0]);
    expect(afterA.points).toHaveLength(1);
    expect(afterA.awaitingInput).toBe(false);

    // Hover preview updates live world distance and adds preview line
    controller.setHoverPoint([3, 4, 0]);
    expect(controller.getState().worldDistance).toBeCloseTo(5, 6);
    expect(controller.root.getObjectByName('measure-hover-preview')).toBeTruthy();

    // Point B (3D diagonal: 3-4-12 => exact Euclidean 13)
    const afterB = controller.pickPoint([3, 4, 12]);
    expect(afterB.points).toHaveLength(2);
    expect(afterB.worldDistance).toBeCloseTo(13, 6);
    expect(afterB.awaitingInput).toBe(true);
    expect(controller.root.getObjectByName('measure-segments')).toBeTruthy();

    // Compute calibration directly from picked points
    const cal = controller.computeCalibration(6.5, 'm');
    expect(cal.ok).toBe(true);
    if (cal.ok) {
      expect(cal.config.metersPerWorldUnit).toBeCloseTo(0.5, 6);
    }

    // Track dispose calls on geometries and materials
    const disposeSpies: Array<ReturnType<typeof vi.spyOn>> = [];
    controller.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
        disposeSpies.push(vi.spyOn(obj.geometry, 'dispose'));
        if (!Array.isArray(obj.material)) {
          disposeSpies.push(vi.spyOn(obj.material, 'dispose'));
        }
      }
    });

    controller.dispose();
    expect(controller.root.children).toHaveLength(0);
    expect(controller.root.visible).toBe(false);
    expect(disposeSpies.length).toBeGreaterThan(0);
    for (const spy of disposeSpies) {
      expect(spy).toHaveBeenCalled();
    }
  });

  it('accumulates multi-segment chain dimensions with full precision before rounding', () => {
    const calibratedCm: MeasurementConfig = {
      calibrated: true,
      metersPerWorldUnit: 1,
      displayUnit: 'cm',
      referenceOrigin: [0, 0, 0],
    };
    const controller = new CanvasMeasureController(calibratedCm);
    controller.setMode('chain');

    controller.pickPoint([0, 0, 0]);
    controller.pickPoint([1.275, 0, 0]);
    controller.pickPoint([2.55, 0, 0]);
    const state = controller.pickPoint([4.0, 0, 0]);

    expect(state.mode).toBe('chain');
    expect(state.points).toHaveLength(4);
    expect(state.worldDistance).toBeCloseTo(4.0, 6);
    expect(state.totalMeters).toBeCloseTo(4.0, 6);
    expect(state.segmentMeters).toHaveLength(3);
    expect(state.segmentMeters[0]).toBeCloseTo(1.275, 6);
    expect(state.segmentMeters[1]).toBeCloseTo(1.275, 6);
    expect(state.segmentMeters[2]).toBeCloseTo(1.45, 6);
    expect(state.hasRoundingMismatch).toBe(true);
    expect(state.segmentLabels).toEqual(['127.5 cm', '127.5 cm', '145 cm']);

    controller.clearPoints();
    expect(controller.getState().points).toHaveLength(0);
    expect(controller.getState().worldDistance).toBe(0);

    controller.reset();
    expect(controller.getState().mode).toBe('none');
    expect(controller.root.visible).toBe(false);
    controller.dispose();
  });
});

describe('VolumePushPullController', () => {
  it('computes vertical drag height delta smoothly and clamps volume height to [0.1, 100] meters', () => {
    // Dragging upward (currentScreenY < startScreenY) increases height
    const upDelta = computePushPullHeightDelta(500, 400, 10, 0.5);
    expect(upDelta).toBeGreaterThan(0);

    // Dragging downward decreases height by equal magnitude
    const downDelta = computePushPullHeightDelta(500, 600, 10, 0.5);
    expect(downDelta).toBeCloseTo(-upDelta, 6);

    // Non-finite inputs return 0 safely
    expect(computePushPullHeightDelta(Number.NaN, 400, 10, 1)).toBe(0);

    const measurement: MeasurementConfig = {
      calibrated: true,
      metersPerWorldUnit: 0.5,
      displayUnit: 'm',
      referenceOrigin: [0, 0, 0],
    };
    const controller = new VolumePushPullController();
    const volume = createSampleVolume({ heightMeters: 2.8, wallThicknessMeters: 0.15 });

    const started = controller.start(volume, measurement);
    expect(started.active).toBe(true);
    expect(started.volumeId).toBe(volume.id);
    expect(started.volumeName).toBe('Cafe Walls');
    expect(started.previewHeightMeters).toBeCloseTo(2.8, 5);
    expect(controller.root.visible).toBe(true);
    expect(controller.root.getObjectByName('pushpull-edge-highlight')).toBeTruthy();

    // Upward drag raises preview height
    controller.beginDrag(400);
    const raised = controller.updateDrag(300, 10);
    expect(raised.previewHeightMeters).toBeGreaterThan(2.8);

    // Extreme downward drag clamps to MIN_PUSH_PULL_HEIGHT_METERS (0.1 m)
    const minClamped = controller.updateDrag(100_000, 20);
    expect(minClamped.previewHeightMeters).toBe(MIN_PUSH_PULL_HEIGHT_METERS);

    // Extreme upward drag clamps to MAX_PUSH_PULL_HEIGHT_METERS (100 m)
    const maxClamped = controller.updateDrag(-100_000, 20);
    expect(maxClamped.previewHeightMeters).toBe(MAX_PUSH_PULL_HEIGHT_METERS);

    // Direct setters clamp safely
    expect(controller.setPreviewHeight(0.01).previewHeightMeters).toBe(MIN_PUSH_PULL_HEIGHT_METERS);
    expect(controller.setPreviewHeight(250).previewHeightMeters).toBe(MAX_PUSH_PULL_HEIGHT_METERS);
    expect(controller.setPreviewHeight(3.4).previewHeightMeters).toBeCloseTo(3.4, 5);
    expect(controller.setWallThickness(0.25).wallThicknessMeters).toBeCloseTo(0.25, 5);

    const finished = controller.finish();
    expect(finished).toEqual({
      volumeId: volume.id,
      heightMeters: 3.4,
      wallThicknessMeters: 0.25,
    });
    expect(controller.getState().active).toBe(false);
    expect(controller.root.visible).toBe(false);

    controller.dispose();
  });
});

describe('AssetPlacementController', () => {
  it('preserves exact real-scale dimensions for oversized furniture without auto-shrinking, updates position/rotation, and cleans up on cancel', () => {
    const doubleBed = STARTER_ASSET_DEFINITIONS.find((d) => d.id === 'asset-double-bed');
    expect(doubleBed).toBeDefined();
    if (!doubleBed) return;

    // 1 world unit = 0.5 meters => 1.8m x 2.0m bed must span 3.6 x 4.0 world units
    const measurement: MeasurementConfig = {
      calibrated: true,
      metersPerWorldUnit: 0.5,
      displayUnit: 'm',
      referenceOrigin: [0, 0, 0],
    };

    const controller = new AssetPlacementController();
    const state = controller.start(doubleBed, measurement);

    expect(state.active).toBe(true);
    expect(state.definitionId).toBe('asset-double-bed');
    expect(state.widthMeters).toBe(1.8);
    expect(state.depthMeters).toBe(2.0);
    expect(state.heightMeters).toBe(0.55);
    expect(controller.root.visible).toBe(true);
    expect(controller.root.scale.x).toBe(1);
    expect(controller.root.scale.y).toBe(1);
    expect(controller.root.scale.z).toBe(1);

    // Verify ground footprint geometry matches true unshrunk physical dimensions (3.6 x 4.0 world units)
    const footprint = controller.root.getObjectByName('asset-ground-footprint') as THREE.LineLoop;
    expect(footprint).toBeTruthy();
    footprint.geometry.computeBoundingBox();
    const box = footprint.geometry.boundingBox!;
    expect(box.max.x - box.min.x).toBeCloseTo(3.6, 5);
    expect(box.max.z - box.min.z).toBeCloseTo(4.0, 5);

    // Position updates move ghost root cleanly
    const moved = controller.updatePosition([2.5, 0, -1.25]);
    expect(moved.position).toEqual([2.5, 0, -1.25]);
    expect(controller.root.position.x).toBeCloseTo(2.5, 6);
    expect(controller.root.position.z).toBeCloseTo(-1.25, 6);

    // Rotation increments and absolute rotation
    const rot45 = controller.rotateByDeg(45);
    expect(rot45.rotationYRad).toBeCloseTo(Math.PI / 4, 6);
    expect(controller.root.rotation.y).toBeCloseTo(Math.PI / 4, 6);

    const rot90More = controller.rotateByDeg(90);
    expect(rot90More.rotationYRad).toBeCloseTo((3 * Math.PI) / 4, 6);

    const rotExact = controller.setRotationDeg(-45);
    expect(rotExact.rotationYRad).toBeCloseTo(-Math.PI / 4, 6);

    // Cancel clears ghost meshes and hides overlay
    controller.cancel();
    expect(controller.getState().active).toBe(false);
    expect(controller.root.children).toHaveLength(0);
    expect(controller.root.visible).toBe(false);

    controller.dispose();
  });
});

describe('CanvasMeasureHud', () => {
  it('renders nothing when no interactive mode is active', () => {
    const { container } = render(<CanvasMeasureHud />);
    expect(container.firstChild).toBeNull();
  });

  it('handles Calibrate mode prompts, unit conversion, Apply Scale submit, and Cancel', () => {
    const onApplyCalibration = vi.fn();
    const onCancelMeasure = vi.fn();

    const { rerender } = render(
      <CanvasMeasureHud
        measureState={{
          mode: 'calibrate',
          points: [],
          hoverPoint: null,
          worldDistance: 0,
          totalMeters: null,
          awaitingInput: false,
          segmentMeters: [],
          segmentLabels: [],
          totalLabel: null,
          hasRoundingMismatch: false,
        }}
        onApplyCalibration={onApplyCalibration}
        onCancelMeasure={onCancelMeasure}
      />,
    );

    expect(screen.getByText('Click point 1 on canvas')).toBeTruthy();

    rerender(
      <CanvasMeasureHud
        measureState={{
          mode: 'calibrate',
          points: [[0, 0, 0]],
          hoverPoint: [4, 0, 0],
          worldDistance: 4,
          totalMeters: null,
          awaitingInput: false,
          segmentMeters: [],
          segmentLabels: [],
          totalLabel: null,
          hasRoundingMismatch: false,
        }}
        onApplyCalibration={onApplyCalibration}
        onCancelMeasure={onCancelMeasure}
      />,
    );

    expect(screen.getByText('Click point 2 on canvas')).toBeTruthy();

    rerender(
      <CanvasMeasureHud
        measureState={{
          mode: 'calibrate',
          points: [
            [0, 0, 0],
            [8, 0, 0],
          ],
          hoverPoint: null,
          worldDistance: 8,
          totalMeters: null,
          awaitingInput: true,
          segmentMeters: [],
          segmentLabels: [],
          totalLabel: null,
          hasRoundingMismatch: false,
        }}
        onApplyCalibration={onApplyCalibration}
        onCancelMeasure={onCancelMeasure}
      />,
    );

    const input = screen.getByLabelText('Known real length') as HTMLInputElement;
    const unitSelect = screen.getByLabelText('Calibration unit') as HTMLSelectElement;

    fireEvent.change(input, { target: { value: '240' } });
    fireEvent.change(unitSelect, { target: { value: 'cm' } });
    fireEvent.click(screen.getByRole('button', { name: /Apply Scale/i }));

    expect(onApplyCalibration).toHaveBeenCalledTimes(1);
    expect(onApplyCalibration.mock.calls[0][0]).toBeCloseTo(2.4, 6);
    expect(onApplyCalibration.mock.calls[0][1]).toBe('cm');

    fireEvent.click(screen.getByRole('button', { name: /Cancel/i }));
    expect(onCancelMeasure).toHaveBeenCalledTimes(1);
  });

  it('handles Chain mode segment count, full-precision readout, Finish Chain, and Clear', () => {
    const onFinishChain = vi.fn();
    const onClearMeasure = vi.fn();
    const onCancelMeasure = vi.fn();

    render(
      <CanvasMeasureHud
        measurementConfig={{
          calibrated: true,
          metersPerWorldUnit: 1,
          displayUnit: 'cm',
          referenceOrigin: [0, 0, 0],
        }}
        measureState={{
          mode: 'chain',
          points: [
            [0, 0, 0],
            [1.275, 0, 0],
            [2.55, 0, 0],
          ],
          hoverPoint: null,
          worldDistance: 2.55,
          totalMeters: 2.55,
          awaitingInput: false,
          segmentMeters: [1.275, 1.275],
          segmentLabels: ['127.5 cm', '127.5 cm'],
          totalLabel: '255 cm',
          hasRoundingMismatch: true,
        }}
        onFinishChain={onFinishChain}
        onClearMeasure={onClearMeasure}
        onCancelMeasure={onCancelMeasure}
      />,
    );

    expect(screen.getByText(/2 segments/i)).toBeTruthy();
    expect(screen.getByText('255 cm')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Finish Chain/i }));
    expect(onFinishChain).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Clear/i }));
    expect(onClearMeasure).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancelMeasure).toHaveBeenCalledTimes(1);
  });

  it('handles Push/Pull mode height/thickness inputs, steppers, and Done callback', () => {
    const onChangePushPullHeight = vi.fn();
    const onChangePushPullThickness = vi.fn();
    const onFinishPushPull = vi.fn();

    render(
      <CanvasMeasureHud
        pushPullState={{
          active: true,
          volumeId: 'vol-1',
          volumeName: 'Cafe Walls',
          baseHeightMeters: 3.0,
          previewHeightMeters: 3.0,
          wallThicknessMeters: 0.15,
        }}
        onChangePushPullHeight={onChangePushPullHeight}
        onChangePushPullThickness={onChangePushPullThickness}
        onFinishPushPull={onFinishPushPull}
      />,
    );

    expect(screen.getByText(/Cafe Walls/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Increase height by 0.2m/i }));
    expect(onChangePushPullHeight).toHaveBeenLastCalledWith(3.2);

    fireEvent.click(screen.getByRole('button', { name: /Decrease height by 0.2m/i }));
    expect(onChangePushPullHeight).toHaveBeenLastCalledWith(2.8);

    fireEvent.change(screen.getByLabelText('Height (m)'), { target: { value: '4.5' } });
    expect(onChangePushPullHeight).toHaveBeenLastCalledWith(4.5);

    fireEvent.change(screen.getByLabelText('Thickness (m)'), { target: { value: '0.2' } });
    expect(onChangePushPullThickness).toHaveBeenLastCalledWith(0.2);

    fireEvent.click(screen.getByRole('button', { name: /Done/i }));
    expect(onFinishPushPull).toHaveBeenCalledTimes(1);
  });

  it('handles Asset Placement mode dimensions, rotation buttons, Place Here, and Cancel', () => {
    const onRotateAssetByDeg = vi.fn();
    const onConfirmAssetPlacement = vi.fn();
    const onCancelAssetPlacement = vi.fn();

    render(
      <CanvasMeasureHud
        assetPlacementState={{
          active: true,
          definitionId: 'asset-double-bed',
          assetName: 'Double Bed',
          widthMeters: 1.8,
          depthMeters: 2.0,
          heightMeters: 0.55,
          position: [1, 0, 2],
          rotationYRad: Math.PI / 4,
        }}
        onRotateAssetByDeg={onRotateAssetByDeg}
        onConfirmAssetPlacement={onConfirmAssetPlacement}
        onCancelAssetPlacement={onCancelAssetPlacement}
      />,
    );

    expect(screen.getByText('Double Bed')).toBeTruthy();
    expect(screen.getByText(/1.8 × 2 × 0.55 m/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Rotate -45°/i }));
    expect(onRotateAssetByDeg).toHaveBeenLastCalledWith(-45);

    fireEvent.click(screen.getByRole('button', { name: /Rotate \+45°/i }));
    expect(onRotateAssetByDeg).toHaveBeenLastCalledWith(45);

    fireEvent.click(screen.getByRole('button', { name: /Rotate 90°/i }));
    expect(onRotateAssetByDeg).toHaveBeenLastCalledWith(90);

    fireEvent.click(screen.getByRole('button', { name: /Place Here/i }));
    expect(onConfirmAssetPlacement).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Cancel/i }));
    expect(onCancelAssetPlacement).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onConfirmAssetPlacement).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancelAssetPlacement).toHaveBeenCalledTimes(2);
  });
});
