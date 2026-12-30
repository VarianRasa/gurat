import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  computeScreenBox,
  isPointInScreenBox,
  isPointInScreenPolygon,
  isWorldPolylineInMarquee,
  segmentIntersectsScreenBox,
} from '../../../src/engine/tools/SelectionMarquee';
import {
  createDefaultEngineSnapshot,
  GuratEngine,
  type GuratEngineEvents,
} from '../../../src/engine/core/GuratEngine';
import { EventBus } from '../../../src/engine/core/EventBus';
import { createDefaultMaterial, type StrokeData } from '../../../src/engine/core/types';

function makeFrontCamera(): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  cam.position.set(0, 0, 10);
  cam.lookAt(0, 0, 0);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld(true);
  return cam;
}

describe('SelectionMarquee math & Drag Select engine integration', () => {
  it('selects strokes inside a Box marquee and strokes crossing through the box', () => {
    const cam = makeFrontCamera();
    const boxPts: Array<[number, number]> = [
      [400, 400],
      [600, 600],
    ];
    const box = computeScreenBox(boxPts)!;
    expect(isPointInScreenBox(500, 500, box)).toBe(true);
    expect(isPointInScreenBox(350, 500, box)).toBe(false);

    // Stroke centered at world origin projects to (500, 500) -> inside box
    expect(
      isWorldPolylineInMarquee(
        [new THREE.Vector3(-0.2, 0, 0), new THREE.Vector3(0.2, 0, 0)],
        'box',
        boxPts,
        cam,
        1000,
        1000,
      ),
    ).toBe(true);

    // Long straight stroke whose endpoints are far outside the box, passing straight through center -> selected!
    expect(
      isWorldPolylineInMarquee(
        [new THREE.Vector3(-6, 0, 0), new THREE.Vector3(6, 0, 0)],
        'box',
        boxPts,
        cam,
        1000,
        1000,
      ),
    ).toBe(true);

    // Stroke far above the box -> NOT selected
    expect(
      isWorldPolylineInMarquee(
        [new THREE.Vector3(-1, 3.5, 0), new THREE.Vector3(1, 3.5, 0)],
        'box',
        boxPts,
        cam,
        1000,
        1000,
      ),
    ).toBe(false);

    // Point behind the camera (z = 20 while cam is at z = 10 looking toward -Z) -> NOT selected
    expect(
      isWorldPolylineInMarquee(
        [new THREE.Vector3(0, 0, 20)],
        'box',
        boxPts,
        cam,
        1000,
        1000,
      ),
    ).toBe(false);

    expect(segmentIntersectsScreenBox(0, 500, 1000, 500, box)).toBe(true);
    expect(segmentIntersectsScreenBox(0, 100, 1000, 100, box)).toBe(false);
  });

  it('selects strokes and closed fills inside a freeform Lasso polygon', () => {
    const cam = makeFrontCamera();
    const lasso: Array<[number, number]> = [
      [420, 420],
      [580, 420],
      [580, 580],
      [420, 580],
    ];
    expect(isPointInScreenPolygon(500, 500, lasso)).toBe(true);
    expect(isPointInScreenPolygon(100, 100, lasso)).toBe(false);

    expect(
      isWorldPolylineInMarquee(
        [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.3, 0.2, 0)],
        'lasso',
        lasso,
        cam,
        1000,
        1000,
      ),
    ).toBe(true);

    // Large closed fill enclosing the entire tiny lasso -> selected via center-in-fill check
    const bigFill = [
      new THREE.Vector3(-5, -5, 0),
      new THREE.Vector3(5, -5, 0),
      new THREE.Vector3(5, 5, 0),
      new THREE.Vector3(-5, 5, 0),
    ];
    expect(
      isWorldPolylineInMarquee(bigFill, 'lasso', lasso, cam, 1000, 1000, true),
    ).toBe(true);
  });

  it('wires drag select in GuratEngine with Box/Lasso overlay events, additive Shift, and click fallback', () => {
    expect(createDefaultEngineSnapshot().selectDragMode).toBe('lasso');
    expect(typeof GuratEngine.prototype.setSelectDragMode).toBe('function');

    const cam = makeFrontCamera();
    const events = new EventBus<GuratEngineEvents>();
    const marqueeEvents: Array<unknown> = [];
    const toastEvents: string[] = [];
    events.on('selectionMarquee', (ev) => marqueeEvents.push(ev));
    events.on('toast', (ev) => toastEvents.push(ev.message));

    const makeStroke = (id: string, x: number, y: number): StrokeData => ({
      id,
      groupId: 'g-1',
      guideId: null,
      brushId: 'technical-pen',
      size: 0.05,
      material: createDefaultMaterial(),
      points: [
        { position: [x - 0.1, y, 0], normal: [0, 0, 1], pressure: 1, tilt: [0, 0], t: 0 },
        { position: [x + 0.1, y, 0], normal: [0, 0, 1], pressure: 1, tilt: [0, 0], t: 1 },
      ],
    });

    const strokeA = makeStroke('s-a', 0, 0); // projects to (500, 500)
    const strokeB = makeStroke('s-b', 0.4, 0.2); // projects near center
    const strokeFar = makeStroke('s-far', 3.5, 3.5); // far top-right corner

    const meshVisible = () => ({ visible: true } as THREE.Mesh);
    let selectedIds: string[] = [];
    let selectedFills: string[] = [];

    const mockEngine = Object.create(GuratEngine.prototype) as Record<string, unknown>;
    Object.assign(mockEngine, {
      disposed: false,
      events,
      selectDragMode: 'box',
      selectDragStartSample: null,
      selectDragPoints: [],
      selectDragMoved: false,
      selectedGuideId: null,
      selectedCanvasId: null,
      selectedLightId: null,
      renderer: {
        domElement: {
          clientWidth: 1000,
          clientHeight: 1000,
          getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 1000 }),
        },
      },
      cameraRig: { camera: cam },
      strokes: new Map([
        ['s-a', strokeA],
        ['s-b', strokeB],
        ['s-far', strokeFar],
      ]),
      strokeMeshes: new Map([
        ['s-a', meshVisible()],
        ['s-b', meshVisible()],
        ['s-far', meshVisible()],
      ]),
      fills: new Map(),
      fillMeshes: new Map(),
      stage: {},
      canvases: {
        evaluateEffectiveRenderState: () => ({ visible: true, editable: true, opacity: 1 }),
        getCanvasGroup: () => null,
      },
      guides: {
        isStrokeAccessibleUnderIsolation: () => true,
      },
      tools: {
        getTool: () => 'select',
        getSelection: () => selectedIds.slice(),
        getSelectedFillIds: () => selectedFills.slice(),
        setSelection: vi.fn((ids: string[]) => {
          selectedIds = ids.slice();
        }),
        setSelectedFills: vi.fn((ids: string[]) => {
          selectedFills = ids.slice();
        }),
      },
      interruptBookmarksPlayback: vi.fn(),
      clearSelectedLight: vi.fn(),
      updateSelectionOverlay: vi.fn(),
      emitSnapshot: vi.fn(),
      handleSelectAt: vi.fn(),
    });

    const sample = (x: number, y: number, shiftKey = false) => ({
      clientX: x,
      clientY: y,
      pressure: 0.5,
      tiltX: 0,
      tiltY: 0,
      pointerType: 'mouse' as const,
      shiftKey,
      timestamp: 10,
    });

    // 1. Box drag over center selects both s-a and s-b in one drag
    (mockEngine as { handleDrawStart: (s: ReturnType<typeof sample>) => void }).handleDrawStart(
      sample(400, 400),
    );
    (mockEngine as { handleDrawMove: (s: ReturnType<typeof sample>) => void }).handleDrawMove(
      sample(620, 620),
    );
    expect(marqueeEvents[marqueeEvents.length - 1]).toEqual({
      mode: 'box',
      points: [
        [400, 400],
        [620, 620],
      ],
    });
    (mockEngine as { handleDrawEnd: (s: ReturnType<typeof sample>) => void }).handleDrawEnd(
      sample(620, 620),
    );

    expect(marqueeEvents[marqueeEvents.length - 1]).toBeNull();
    expect(selectedIds).toEqual(['s-a', 's-b']);
    expect(toastEvents[toastEvents.length - 1]).toBe('2 strokes selected');
    expect(mockEngine.handleSelectAt).not.toHaveBeenCalled();

    // 2. Shift + Box drag over far corner adds s-far without losing s-a / s-b
    (mockEngine as { handleDrawStart: (s: ReturnType<typeof sample>) => void }).handleDrawStart(
      sample(750, 0, true),
    );
    (mockEngine as { handleDrawMove: (s: ReturnType<typeof sample>) => void }).handleDrawMove(
      sample(1000, 260, true),
    );
    (mockEngine as { handleDrawEnd: (s: ReturnType<typeof sample>) => void }).handleDrawEnd(
      sample(1000, 260, true),
    );
    expect(selectedIds).toEqual(['s-a', 's-b', 's-far']);

    // 3. Short click (< 5px) falls back to single-click handleSelectAt
    (mockEngine as { handleDrawStart: (s: ReturnType<typeof sample>) => void }).handleDrawStart(
      sample(500, 500),
    );
    (mockEngine as { handleDrawEnd: (s: ReturnType<typeof sample>) => void }).handleDrawEnd(
      sample(502, 501),
    );
    expect(mockEngine.handleSelectAt).toHaveBeenCalledTimes(1);
  });
});
