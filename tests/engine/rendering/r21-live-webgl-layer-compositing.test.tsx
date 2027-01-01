import { describe, expect, it, vi } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import * as THREE from 'three';
import {
  createDefaultMaterial,
  createDefaultProject,
  type StrokeData,
} from '../../../src/engine/core/types';
import { BrushTextureFactory } from '../../../src/engine/brushes/BrushTextureFactory';
import {
  StrokeMaterialFactory,
  type GuratMaterialUniforms,
} from '../../../src/engine/brushes/StrokeMaterialFactory';
import { CanvasPlaneManager } from '../../../src/engine/canvases/CanvasPlaneManager';
import {
  deserializeGuratProject,
  serializeGuratProject,
} from '../../../src/storage/GuratSerializer';
import { CanvasesRail } from '../../../src/ui/components/CanvasesRail';
import { useGuratStore } from '../../../src/ui/store/useGuratStore';

describe('R2.1 Live WebGL Per-Layer Compositing (Blend Modes, Clipping, Alpha Lock, Non-Destructive Mask)', () => {
  it('configures hardware WebGL Multiply & Screen custom blending + premul uniform and stencil clipping/masking roles', () => {
    const textures = new BrushTextureFactory();
    const factory = new StrokeMaterialFactory(textures);
    const mat = factory.createMaterial(
      createDefaultMaterial(),
      'solid',
      undefined,
      true,
    ) as THREE.MeshStandardMaterial;

    // Verify shader injection includes uLayerBlendPremul premultiplication
    const fakeShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: '#include <common>\nvoid main() {\n#include <project_vertex>\n}',
      fragmentShader:
        '#include <common>\nvoid main() {\n#include <color_fragment>\n#include <lights_fragment_end>\n#include <opaque_fragment>\n#include <tonemapping_fragment>\n}',
    };
    mat.onBeforeCompile(fakeShader as never, {} as never);
    expect(fakeShader.fragmentShader).toContain('uLayerBlendPremul');

    const uniforms = mat.userData.guratUniforms as GuratMaterialUniforms;

    // Multiply + Clip-to-Base
    factory.applyRenderModifiers(mat, 1, 0.8, false, null, undefined, {
      blendMode: 'multiply',
      stencilRole: 'clip-to-base',
      stencilRef: 5,
    });
    expect(uniforms.uLayerBlendPremul.value).toBe(1);
    expect(mat.blending).toBe(THREE.CustomBlending);
    expect(mat.blendSrc).toBe(THREE.DstColorFactor);
    expect(mat.blendDst).toBe(THREE.OneMinusSrcAlphaFactor);
    expect(mat.stencilWrite).toBe(true);
    expect(mat.stencilFunc).toBe(THREE.EqualStencilFunc);
    expect(mat.stencilRef).toBe(5);
    expect(mat.stencilWriteMask).toBe(0x00);

    // Screen + Non-Destructive Mask write
    factory.applyRenderModifiers(mat, 1, 1, false, null, undefined, {
      blendMode: 'screen',
      stencilRole: 'write-mask',
      stencilRef: 0x80,
    });
    expect(uniforms.uLayerBlendPremul.value).toBe(1);
    expect(mat.blendSrc).toBe(THREE.OneMinusDstColorFactor);
    expect(mat.blendDst).toBe(THREE.OneFactor);
    expect(mat.colorWrite).toBe(false);
    expect(mat.stencilRef).toBe(0x80);
    expect(mat.stencilZPass).toBe(THREE.ReplaceStencilOp);

    // Normal + Unmasked artwork test
    factory.applyRenderModifiers(mat, 1, 1, false, null, undefined, {
      blendMode: 'normal',
      stencilRole: 'test-unmasked',
      stencilRef: 0x80,
    });
    expect(uniforms.uLayerBlendPremul.value).toBe(0);
    expect(mat.blending).toBe(THREE.NormalBlending);
    expect(mat.colorWrite).toBe(true);
    expect(mat.stencilFunc).toBe(THREE.NotEqualStencilFunc);

    factory.dispose();
    textures.dispose();
  });

  it('resolves base->clipped stencil refs, alpha lock, and mask flags cleanly in CanvasPlaneManager & persists via .gurat', () => {
    const canvases = new CanvasPlaneManager();
    const cam = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    cam.position.set(0, 0, 10);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld(true);

    const plane = canvases.createViewAlignedCanvas(cam, new THREE.Vector3(0, 0, 0), 'Illustration');
    const baseLayerId = plane.layers[0].id;
    const shadowLayer = canvases.addLayer(plane.id, 'Shadow')!;

    canvases.setLayerBlendMode(plane.id, shadowLayer.id, 'multiply');
    canvases.setLayerClipToBelow(plane.id, shadowLayer.id, true);
    canvases.setLayerAlphaLock(plane.id, baseLayerId, true);
    canvases.setLayerMaskEnabled(plane.id, shadowLayer.id, true);

    const baseComp = canvases.resolveLayerCompositing(plane.id, baseLayerId);
    const shadowComp = canvases.resolveLayerCompositing(plane.id, shadowLayer.id);
    expect(baseComp).not.toBeNull();
    expect(shadowComp).not.toBeNull();
    expect(baseComp!.writesBaseStencilRef).not.toBeNull();
    expect(shadowComp!.blendMode).toBe('multiply');
    expect(shadowComp!.clipToBelow).toBe(true);
    expect(shadowComp!.clipTargetStencilRef).toBe(baseComp!.writesBaseStencilRef);
    expect(shadowComp!.maskEnabled).toBe(true);

    // Bottom layer refuses clipToBelow
    canvases.setLayerClipToBelow(plane.id, baseLayerId, true);
    expect(canvases.resolveLayerCompositing(plane.id, baseLayerId)!.clipToBelow).toBe(false);

    // Persistence round-trip for layers + mask/alphaLocked strokes
    const project = createDefaultProject('r21-persist', 'Illustration Test');
    project.canvases = canvases.getCanvases();
    const maskStroke: StrokeData = {
      id: 'stroke-mask-1',
      groupId: project.groups[0].id,
      guideId: null,
      canvasId: plane.id,
      canvasLayerId: shadowLayer.id,
      brushId: 'technical-pen',
      size: 0.08,
      material: createDefaultMaterial(),
      isMaskStroke: true,
      points: [
        { position: [0, 0, 0], normal: [0, 0, 1], pressure: 1, tilt: [0, 0], t: 0 },
        { position: [1, 0, 0], normal: [0, 0, 1], pressure: 1, tilt: [0, 0], t: 1 },
      ],
    };
    const alphaStroke: StrokeData = {
      ...maskStroke,
      id: 'stroke-alpha-1',
      canvasLayerId: baseLayerId,
      isMaskStroke: undefined,
      alphaLocked: true,
    };
    project.strokes.push(maskStroke, alphaStroke);

    const json = serializeGuratProject(project);
    const parsed = deserializeGuratProject(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const restoredShadow = parsed.project.canvases[0].layers[1];
      expect(restoredShadow.blendMode).toBe('multiply');
      expect(restoredShadow.clipToBelow).toBe(true);
      expect(restoredShadow.maskEnabled).toBe(true);
      expect(parsed.project.canvases[0].layers[0].alphaLock).toBe(true);
      expect(parsed.project.strokes[0].isMaskStroke).toBe(true);
      expect(parsed.project.strokes[1].alphaLocked).toBe(true);
    }

    canvases.dispose();
  });

  it('wires Blend Mode, Alpha Lock, Clip, Mask, Paint Mask, and A/B controls in CanvasesRail UI', () => {
    const setCanvasLayerBlendMode = vi.fn();
    const setCanvasLayerAlphaLock = vi.fn();
    const setCanvasLayerClipToBelow = vi.fn();
    const setCanvasLayerMaskEnabled = vi.fn();
    const setCanvasLayerMaskPaintMode = vi.fn();
    const duplicateCanvasLayerWithArtwork = vi.fn();

    const baseSnapshot = useGuratStore.getState().snapshot;
    useGuratStore.setState({
      canvasesRailOpen: true,
      layersCanvasId: 'canvas-1',
      engine: {
        setActiveCanvas: vi.fn(),
        setActiveCanvasLayer: vi.fn(),
        setCanvasLayerBlendMode,
        setCanvasLayerAlphaLock,
        setCanvasLayerClipToBelow,
        setCanvasLayerMaskEnabled,
        setCanvasLayerMaskPaintMode,
        duplicateCanvasLayerWithArtwork,
        toggleABLayerPair: vi.fn(),
        setCanvasLayerVisible: vi.fn(),
        setCanvasLayerLocked: vi.fn(),
        setCanvasLayerOpacity: vi.fn(),
        toggleCanvasLayerReference: vi.fn(),
        reorderCanvasLayer: vi.fn(),
        deleteCanvasLayer: vi.fn(),
        addCanvasLayer: vi.fn(),
      } as never,
      snapshot: {
        ...baseSnapshot,
        activeCanvasId: 'canvas-1',
        canvases: [
          {
            id: 'canvas-1',
            name: 'Sketch Sheet',
            visible: true,
            locked: false,
            position: [0, 0, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            width: 4,
            height: 3,
            clipToBounds: false,
            activeLayerId: 'layer-2',
            layers: [
              { id: 'layer-1', name: 'Base Ink', visible: true, locked: false, opacity: 1, isReference: false },
              {
                id: 'layer-2',
                name: 'Shadow',
                visible: true,
                locked: false,
                opacity: 0.9,
                isReference: false,
                blendMode: 'normal',
                maskEnabled: true,
              },
            ],
          },
        ],
      },
    });

    render(<CanvasesRail />);

    // Open three-dots overflow menu for Shadow (layer-2)
    fireEvent.click(screen.getByRole('button', { name: 'Options for Shadow' }));
    fireEvent.change(screen.getByLabelText('Blend mode for Shadow'), { target: { value: 'multiply' } });
    expect(setCanvasLayerBlendMode).toHaveBeenCalledWith('canvas-1', 'layer-2', 'multiply');

    fireEvent.click(screen.getByRole('button', { name: 'Clip Shadow to below' }));
    expect(setCanvasLayerClipToBelow).toHaveBeenCalledWith('canvas-1', 'layer-2', true);

    fireEvent.click(screen.getByRole('button', { name: 'Paint Mask on Shadow' }));
    expect(setCanvasLayerMaskPaintMode).toHaveBeenCalledWith('canvas-1', 'layer-2', true);

    // Open three-dots overflow menu for Base Ink (layer-1)
    fireEvent.click(screen.getByRole('button', { name: 'Options for Base Ink' }));
    fireEvent.click(screen.getByRole('button', { name: 'Alpha Lock Base Ink' }));
    expect(setCanvasLayerAlphaLock).toHaveBeenCalledWith('canvas-1', 'layer-1', true);

    fireEvent.click(screen.getByRole('button', { name: 'Create A/B copy of Base Ink' }));
    expect(duplicateCanvasLayerWithArtwork).toHaveBeenCalledWith('canvas-1', 'layer-1', true);
  });
});
