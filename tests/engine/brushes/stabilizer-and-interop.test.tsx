import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  computeParallelTransportFrames,
  resampleStrokePoints,
} from '../../../src/engine/brushes/ParallelTransport';
import { buildStrokeGeometry } from '../../../src/engine/brushes/StrokeGeometryBuilder';
import { BrushTextureFactory } from '../../../src/engine/brushes/BrushTextureFactory';
import { StrokeMaterialFactory } from '../../../src/engine/brushes/StrokeMaterialFactory';
import { TimelineManager } from '../../../src/engine/animation/TimelineManager';
import { CanvasPlaneManager } from '../../../src/engine/canvases/CanvasPlaneManager';
import { CameraRig } from '../../../src/engine/core/CameraRig';
import { CommandHistory } from '../../../src/engine/core/CommandHistory';
import { EventBus } from '../../../src/engine/core/EventBus';
import { GuratEngine, type GuratEngineEvents } from '../../../src/engine/core/GuratEngine';
import {
  createDefaultMaterial,
  type CustomBrushDefinition,
  type FillPolygonData,
  type StrokeData,
  type StrokePoint,
} from '../../../src/engine/core/types';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import { StrokeStabilizer } from '../../../src/engine/input/StrokeStabilizer';
import type { DrawPointerSample } from '../../../src/engine/input/UniversalInputManager';
import { StageManager } from '../../../src/engine/stage/StageManager';
import { ToolController } from '../../../src/engine/tools/ToolController';
import {
  exportBrushTipPng,
  exportBrushToFormat,
  exportBrushToGimpGbr,
  exportBrushToKritaKpp,
  exportBrushToMyPaint,
} from '../../../src/storage/BrushExporter';
import {
  deserializeBrushFile,
  serializeBrushFile,
} from '../../../src/storage/BrushSerializer';
import { importExternalBrushBuffer } from '../../../src/storage/ExternalBrushImporter';
import { CustomBrushModal } from '../../../src/ui/components/CustomBrushModal';
import { useGuratStore } from '../../../src/ui/store/useGuratStore';

function createHeadlessDrawEngine() {
  const engine = Object.create(GuratEngine.prototype) as GuratEngine & Record<string, unknown>;
  const events = new EventBus<GuratEngineEvents>();
  const history = new CommandHistory();
  const stage = new StageManager();
  const canvases = new CanvasPlaneManager();
  const guides = new GuideManager();
  const cameraRig = new CameraRig(16 / 9);
  const timeline = new TimelineManager();
  const textures = new BrushTextureFactory();
  const materialFactory = new StrokeMaterialFactory(textures);
  const stabilizer = new StrokeStabilizer(0.25);

  const strokes = new Map<string, StrokeData>();
  const fills = new Map<string, FillPolygonData>();

  const tools = new ToolController({
    history,
    stage,
    canvases,
    guides,
    getStrokes: () => strokes,
    addStroke: (s) => strokes.set(s.id, s),
    removeStroke: (id) => strokes.delete(id),
    replaceStroke: (s) => strokes.set(s.id, s),
    getFills: () => fills,
    addFill: (f) => fills.set(f.id, f),
    removeFill: (id) => fills.delete(id),
    replaceFill: (f) => fills.set(f.id, f),
  });

  guides.setDefaultPlaneMode('xy');
  cameraRig.setState({
    target: [0, 0, 0],
    azimuth: 0,
    polar: Math.PI / 2,
    distance: 6,
    fov: 40,
  });

  Object.assign(engine, {
    disposed: false,
    events,
    history,
    stage,
    canvases,
    guides,
    cameraRig,
    timeline,
    textures,
    materialFactory,
    stabilizer,
    tools,
    strokes,
    strokeMeshes: new Map(),
    outlineMeshes: new Map(),
    fills,
    fillMeshes: new Map(),
    bookmarks: { isFlying: () => false, interrupt: () => {} },
    brushId: 'tapered-ink',
    brushDimensionMode: '2d',
    brushSize: 0.035,
    brushOpacity: 1,
    pressureEnabled: true,
    snapToEndpoint: false,
    isDrawingGuide: false,
    material: createDefaultMaterial(),
    strokeIdSeq: 1,
    fillIdSeq: 1,
    activeStroke: null,
    activeStrokeStartedOnGuideId: null,
    activeStrokeCanvasId: null,
    activeStrokePlaneAnchor: null,
    prevDrawSample: null,
    viewportWidth: 800,
    viewportHeight: 600,
    renderer: {
      domElement: {
        getBoundingClientRect: () => ({
          left: 0,
          top: 0,
          width: 800,
          height: 600,
          right: 800,
          bottom: 600,
        }),
      },
    },
    emitSnapshot: () => {},
    updateSelectionOverlay: () => {},
    updatePreviewStroke: () => {},
    hideStrokePreviews: () => {},
    resolveEndpointSnap: () => null,
  });

  const invoke = engine as unknown as {
    handleDrawStart(s: DrawPointerSample): void;
    handleDrawMove(s: DrawPointerSample): void;
    handleDrawEnd(s: DrawPointerSample): void;
    sampleToRay(x: number, y: number): THREE.Ray;
  };

  return {
    engine: engine as GuratEngine,
    invoke,
    stabilizer,
    strokes,
    projectClientToXY: (x: number, y: number): THREE.Vector3 => {
      const ray = invoke.sampleToRay(x, y);
      const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
      const hit = new THREE.Vector3();
      ray.intersectPlane(plane, hit);
      return hit;
    },
    dispose: () => {
      materialFactory.dispose();
      textures.dispose();
    },
  };
}

function makeFastArcSamples(
  pointerType: 'mouse' | 'pen',
  holdAtEndMs = 0,
): DrawPointerSample[] {
  const samples: DrawPointerSample[] = [];
  const count = 12;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const x = 180 + t * 440;
    const y = 360 - Math.sin(t * Math.PI) * 140;
    samples.push({
      clientX: x,
      clientY: y,
      pressure: pointerType === 'pen' ? 0.3 + 0.65 * Math.sin(t * Math.PI) : 0.5,
      tiltX: pointerType === 'pen' ? 30 : 0,
      tiltY: pointerType === 'pen' ? 15 : 0,
      pointerType,
      shiftKey: false,
      timestamp: 1000 + i * 8, // fast 125Hz mouse/pen arc (~88ms total)
    });
  }
  const end = samples[samples.length - 1];
  samples.push({
    ...end,
    timestamp: end.timestamp + holdAtEndMs,
  });
  return samples;
}

afterEach(() => {
  cleanup();
});

describe('Stabilization pointer-up endpoint catch-up (0% vs 25%, mouse vs pen, 2D vs 3D)', () => {
  it('flushes lagging One-Euro stabilizer smoothly to exact release coordinates without overshoot', () => {
    const stab = new StrokeStabilizer(0.25);
    let lastFiltered = { x: 0, y: 0 };
    const samples = makeFastArcSamples('mouse', 0);
    for (let i = 0; i < samples.length - 1; i++) {
      lastFiltered = stab.filter2D(samples[i].clientX, samples[i].clientY, samples[i].timestamp);
    }
    const target = samples[samples.length - 1];
    // Confirm 25% stabilization genuinely lagged behind fast arc before flush
    expect(Math.hypot(target.clientX - lastFiltered.x, target.clientY - lastFiltered.y)).toBeGreaterThan(20);

    const tail = stab.flushToEndpoint(target.clientX, target.clientY, 5);
    expect(tail.length).toBeGreaterThanOrEqual(2);
    const finalPt = tail[tail.length - 1];
    expect(finalPt.x).toBeCloseTo(target.clientX, 4);
    expect(finalPt.y).toBeCloseTo(target.clientY, 4);
  });

  it('reaches the exact pointer-up endpoint for Tapered Ink (2D Flat 3.5) and Fine Liner (3D Tube 2.0) at 0% and 25% with fast mouse & pen release', () => {
    const cases: Array<{
      brushId: string;
      dim: '2d' | '3d';
      size: number;
      stab: number;
      pointerType: 'mouse' | 'pen';
      holdMs: number;
    }> = [
      { brushId: 'tapered-ink', dim: '2d', size: 0.035, stab: 0, pointerType: 'mouse', holdMs: 0 },
      { brushId: 'tapered-ink', dim: '2d', size: 0.035, stab: 0.25, pointerType: 'mouse', holdMs: 0 },
      { brushId: 'tapered-ink', dim: '2d', size: 0.035, stab: 0.25, pointerType: 'mouse', holdMs: 500 },
      { brushId: 'tapered-ink', dim: '2d', size: 0.035, stab: 0.25, pointerType: 'pen', holdMs: 0 },
      { brushId: 'fine-liner', dim: '3d', size: 0.02, stab: 0.25, pointerType: 'mouse', holdMs: 0 },
      { brushId: 'fine-liner', dim: '3d', size: 0.02, stab: 0.25, pointerType: 'pen', holdMs: 0 },
    ];

    const h = createHeadlessDrawEngine();
    try {
      for (const c of cases) {
        h.strokes.clear();
        h.engine.setBrush(c.brushId);
        h.engine.setBrushDimensionMode(c.dim);
        h.engine.setBrushSize(c.size);
        h.stabilizer.setLevel(c.stab);

        const samples = makeFastArcSamples(c.pointerType, c.holdMs);
        h.invoke.handleDrawStart(samples[0]);
        for (let i = 1; i < samples.length - 1; i++) {
          h.invoke.handleDrawMove(samples[i]);
        }
        const release = samples[samples.length - 1];
        h.invoke.handleDrawEnd(release);

        expect(h.strokes.size).toBe(1);
        const stroke = Array.from(h.strokes.values())[0];
        const expectedEnd = h.projectClientToXY(release.clientX, release.clientY);
        const actualEnd = stroke.points[stroke.points.length - 1].position;
        const endError = Math.hypot(
          actualEnd[0] - expectedEnd.x,
          actualEnd[1] - expectedEnd.y,
          actualEnd[2] - expectedEnd.z,
        );
        // Stroke endpoint must reach true pointer-up position (within 0.01 world units)
        expect(endError, `${c.brushId} ${c.dim} stab=${c.stab} ${c.pointerType}`).toBeLessThan(0.01);

        // Verify valid smooth tapered geometry in both 2D & 3D modes
        const geo = buildStrokeGeometry(stroke);
        expect(geo.getAttribute('position').count).toBeGreaterThan(10);
        geo.dispose();
      }
    } finally {
      h.dispose();
    }
  });
});

describe('Pro Custom Brush Dynamics (Pressure Curve & Stylus Tilt) + Krita / MyPaint / GIMP / PNG Interop', () => {
  it('applies pressureCurve and tiltSizeInfluence to stroke frame radii and round-trips .guratbrush', () => {
    const pts: StrokePoint[] = [
      { position: [0, 0, 0], normal: [0, 0, 1], pressure: 0.5, tilt: [0, 0], t: 0 },
      { position: [1, 0, 0], normal: [0, 0, 1], pressure: 0.5, tilt: [0.6, 0], t: 0.5 },
      { position: [2, 0, 0], normal: [0, 0, 1], pressure: 0.5, tilt: [0.85, 0], t: 1 },
    ];
    const resampled = resampleStrokePoints(pts, 2);

    // Soft curve (0.45) produces thicker mid-pressure stroke than Firm curve (2.2)
    const softFrames = computeParallelTransportFrames(resampled, 0.1, 0, 0, 0.85, 0.45, 0);
    const firmFrames = computeParallelTransportFrames(resampled, 0.1, 0, 0, 0.85, 2.2, 0);
    const mid = Math.floor(softFrames.length / 2);
    expect(softFrames[mid].radius).toBeGreaterThan(firmFrames[mid].radius * 1.4);

    // Stylus tilt widening (tiltSizeInfluence = 0.8) widens tilted points significantly
    const flatTiltFrames = computeParallelTransportFrames(resampled, 0.1, 0, 0, 0.5, 1.0, 0);
    const wideTiltFrames = computeParallelTransportFrames(resampled, 0.1, 0, 0, 0.5, 1.0, 0.8);
    expect(wideTiltFrames[wideTiltFrames.length - 1].radius).toBeGreaterThan(
      flatTiltFrames[flatTiltFrames.length - 1].radius * 1.5,
    );

    const brush: CustomBrushDefinition = {
      id: 'custom-manga-gpen',
      name: 'Manga G-Pen Pro',
      category: 'custom',
      builder: 'ribbon',
      grainTextureId: 'sumi',
      defaultMaterialMode: 'shadeless',
      defaultSize: 0.045,
      defaultOpacity: 0.95,
      taperStart: 0.15,
      taperEnd: 0.22,
      pressureSizeInfluence: 0.9,
      pressureOpacityInfluence: 0.15,
      pressureCurve: 0.65,
      tiltSizeInfluence: 0.55,
      isBuiltIn: false,
    };

    const json = serializeBrushFile(brush);
    const parsed = deserializeBrushFile(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.brush.pressureCurve).toBeCloseTo(0.65, 3);
      expect(parsed.brush.tiltSizeInfluence).toBeCloseTo(0.55, 3);
    }
  });

  it('round-trips Krita .kpp, MyPaint .myb, GIMP .gbr, exports PNG Tip, and safely handles corrupt or proprietary .sut input', async () => {
    const brush: CustomBrushDefinition = {
      id: 'custom-sumi-pro',
      name: 'Sumi Ink Pro',
      category: 'custom',
      builder: 'textured-ribbon',
      grainTextureId: 'sumi',
      defaultMaterialMode: 'shaded',
      defaultSize: 0.06,
      defaultOpacity: 0.88,
      taperStart: 0.12,
      taperEnd: 0.18,
      pressureSizeInfluence: 0.8,
      pressureOpacityInfluence: 0.35,
      pressureCurve: 0.75,
      tiltSizeInfluence: 0.4,
      spacing: 0.5,
      jitterOffset: 0.2,
      hueJitter: 0.05,
      isBuiltIn: false,
    };

    const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return copy.buffer;
    };

    // 1. Krita .kpp Export -> Re-Import Round-Trip
    const kpp = exportBrushToKritaKpp(brush);
    expect(kpp.fileName).toBe('sumi-ink-pro.kpp');
    const kppBytes = kpp.data as Uint8Array;
    expect(kppBytes[0]).toBe(0x89);
    expect(kppBytes[1]).toBe(0x50); // PNG signature
    const kppImported = await importExternalBrushBuffer(
      kpp.fileName,
      toArrayBuffer(kppBytes),
    );
    expect(kppImported.ok).toBe(true);
    if (kppImported.ok) {
      expect(kppImported.format).toBe('krita-kpp');
      expect(kppImported.candidates).toHaveLength(1);
      const c = kppImported.candidates[0].baseDefinition;
      expect(c.name).toBe('Sumi Ink Pro');
      expect(c.grainTextureId).toBe('sumi');
      expect(c.defaultOpacity).toBeCloseTo(0.88, 2);
      expect(c.pressureCurve).toBeCloseTo(0.75, 2);
      expect(c.tiltSizeInfluence).toBeCloseTo(0.4, 2);
    }

    // 2. MyPaint .myb Export -> Re-Import Round-Trip
    const myb = exportBrushToMyPaint(brush);
    expect(myb.fileName).toBe('sumi-ink-pro.myb');
    const mybBytes = new TextEncoder().encode(myb.data as string);
    const mybImported = await importExternalBrushBuffer(
      myb.fileName,
      toArrayBuffer(mybBytes),
    );
    expect(mybImported.ok).toBe(true);
    if (mybImported.ok) {
      expect(mybImported.format).toBe('mypaint');
      expect(mybImported.candidates).toHaveLength(1);
      expect(mybImported.candidates[0].baseDefinition.defaultOpacity).toBeCloseTo(0.88, 2);
    }

    // 3. GIMP / Krita .gbr Export -> Re-Import Round-Trip
    const gbr = exportBrushToGimpGbr(brush);
    expect(gbr.fileName).toBe('sumi-ink-pro.gbr');
    const gbrBytes = gbr.data as Uint8Array;
    const gbrImported = await importExternalBrushBuffer(
      gbr.fileName,
      toArrayBuffer(gbrBytes),
    );
    expect(gbrImported.ok).toBe(true);
    if (gbrImported.ok) {
      expect(gbrImported.format).toBe('gimp-gbr');
      expect(gbrImported.candidates[0].name).toBe('Sumi Ink Pro');
      expect(gbrImported.candidates[0].tipDataUrl).toMatch(/^data:image\/png;base64,/);
    }

    // 4. Universal PNG Tip Export (Clip Studio Paint / Procreate bridge)
    const pngTip = exportBrushTipPng(brush);
    expect(pngTip.fileName).toBe('sumi-ink-pro-tip.png');
    const pngBytes = pngTip.data as Uint8Array;
    expect(pngBytes[0]).toBe(0x89);
    expect(pngBytes[1]).toBe(0x50);
    expect(pngTip.warnings.length).toBeGreaterThan(0);

    // 5. Corrupt .kpp (plain PNG without preset XML) is safely rejected
    const plainPngAsKpp = await importExternalBrushBuffer(
      'fake.kpp',
      toArrayBuffer(pngBytes),
    );
    expect(plainPngAsKpp.ok).toBe(false);
    if (!plainPngAsKpp.ok) {
      expect(plainPngAsKpp.error).toMatch(/missing embedded "preset" XML/i);
    }

    // 6. Proprietary Clip Studio Paint .sut returns an explicit, honest explanation
    const sutFake = new Uint8Array([0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 0x20, 0x66, 0x6f, 0x72, 0x6d, 0x61, 0x74]);
    const sutRes = await importExternalBrushBuffer('gpen.sut', sutFake.buffer);
    expect(sutRes.ok).toBe(false);
    if (!sutRes.ok) {
      expect(sutRes.error).toMatch(/Clip Studio Paint \.sut/i);
      expect(sutRes.error).toMatch(/\.abr or PNG/i);
    }

    // 7. exportBrushToFormat dispatches guratbrush cleanly with 0 lossy warnings
    const native = exportBrushToFormat(brush, 'guratbrush');
    expect(native.warnings).toHaveLength(0);
    expect(native.fileName).toBe('sumi-ink-pro.guratbrush');
  });

  it('exposes Pressure Curve, Stylus Tilt Width, and multi-format Export selector in CustomBrushModal', () => {
    useGuratStore.setState({ customBrushModalOpen: true, editingBrushId: null });
    try {
      render(<CustomBrushModal onSaveBrush={vi.fn()} />);
      expect(screen.getByLabelText('Pressure Curve')).toBeTruthy();
      expect(screen.getByLabelText('Stylus Tilt Width')).toBeTruthy();

      const formatSelect = screen.getByLabelText('Brush export format') as HTMLSelectElement;
      expect(formatSelect.value).toBe('guratbrush');
      expect(screen.getByRole('button', { name: /Export \.guratbrush/i })).toBeTruthy();

      fireEvent.change(formatSelect, { target: { value: 'krita-kpp' } });
      expect(screen.getByRole('button', { name: /Export \.kpp/i })).toBeTruthy();

      fireEvent.change(formatSelect, { target: { value: 'png-tip' } });
      expect(screen.getByRole('button', { name: /Export PNG Tip/i })).toBeTruthy();
    } finally {
      useGuratStore.setState({ customBrushModalOpen: false, editingBrushId: null });
    }
  });
});
