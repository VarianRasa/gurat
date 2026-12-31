import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import * as THREE from 'three';
import {
  BRUSH_SHADER_FX_IDS,
  createDefaultMaterial,
  createDefaultProject,
  type CustomBrushDefinition,
  type FillPolygonData,
  type StrokeData,
} from '../../../src/engine/core/types';
import { BrushTextureFactory } from '../../../src/engine/brushes/BrushTextureFactory';
import {
  SHADER_FX_INDEX,
  StrokeMaterialFactory,
  type GuratMaterialUniforms,
} from '../../../src/engine/brushes/StrokeMaterialFactory';
import { getBrushPreset } from '../../../src/engine/brushes/BrushPresets';
import {
  deserializeBrushFile,
  serializeBrushFile,
} from '../../../src/storage/BrushSerializer';
import {
  deserializeGuratProject,
  serializeGuratProject,
} from '../../../src/storage/GuratSerializer';
import { exportSceneToOBJPackage } from '../../../src/engine/export/ObjExporter';
import { ColorMaterialPopover } from '../../../src/ui/components/ColorMaterialPopover';
import { useGuratStore } from '../../../src/ui/store/useGuratStore';

describe('Glass and Light Emission (Pancaran Cahaya) Brush Engine', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('registers glass material mode, glass-prism & light-rays shader FX, and curated presets', () => {
    expect(BRUSH_SHADER_FX_IDS).toContain('glass-prism');
    expect(BRUSH_SHADER_FX_IDS).toContain('light-rays');
    expect(SHADER_FX_INDEX['glass-prism']).toBe(9);
    expect(SHADER_FX_INDEX['light-rays']).toBe(10);

    const crystalGlass = getBrushPreset('crystal-glass');
    expect(crystalGlass.id).toBe('crystal-glass');
    expect(crystalGlass.defaultMaterialMode).toBe('glass');
    expect(crystalGlass.shaderFx).toBe('glass-prism');

    const frostedGlass = getBrushPreset('frosted-glass');
    expect(frostedGlass.id).toBe('frosted-glass');
    expect(frostedGlass.defaultMaterialMode).toBe('glass');

    const lightRays = getBrushPreset('light-rays');
    expect(lightRays.id).toBe('light-rays');
    expect(lightRays.defaultMaterialMode).toBe('glow');
    expect(lightRays.shaderFx).toBe('light-rays');
  });

  it('compiles glass and light-rays materials with Fresnel/caustic/beam GLSL, translucency, and shared uTime', () => {
    const textures = new BrushTextureFactory();
    const factory = new StrokeMaterialFactory(textures);

    const glassConfig = {
      ...createDefaultMaterial(),
      color: '#bae6fd',
      opacity: 0.9,
      mode: 'glass' as const,
    };
    const glassMat = factory.createMaterial(
      glassConfig,
      'caustics',
      undefined,
      true,
      false,
      'glass-prism',
      1.2,
    ) as THREE.MeshStandardMaterial;

    expect(glassMat).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(glassMat.transparent).toBe(true);
    expect(glassMat.depthWrite).toBe(false);
    expect(glassMat.roughness).toBeCloseTo(0.08, 4);
    expect(glassMat.userData.guratMode).toBe('glass');
    expect(glassMat.userData.guratShaderFx).toBe('glass-prism');
    const glassUniforms = glassMat.userData.guratUniforms as GuratMaterialUniforms;
    expect(glassUniforms.uShaderFx.value).toBe(9);
    expect(glassUniforms.uShaderSpeed.value).toBeCloseTo(1.2, 4);

    // Invoke onBeforeCompile with synthetic shader shell to verify GLSL injection has Fresnel + prism + rays
    const fakeGlassShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: '#include <common>\nvoid main() {\n#include <project_vertex>\n}',
      fragmentShader:
        '#include <common>\nvoid main() {\n#include <color_fragment>\n#include <lights_fragment_end>\n#include <opaque_fragment>\n#include <tonemapping_fragment>\n}',
    };
    glassMat.onBeforeCompile(fakeGlassShader as never, {} as never);
    expect(fakeGlassShader.vertexShader).toContain('vGuratViewNormal');
    expect(fakeGlassShader.vertexShader).toContain('vGuratViewPos');
    expect(fakeGlassShader.fragmentShader).toContain('guratGlassFresnel');
    expect(fakeGlassShader.fragmentShader).toContain('guratGlassDispersion');
    expect(fakeGlassShader.fragmentShader).toContain('glass-prism');
    expect(fakeGlassShader.fragmentShader).toContain('light-rays');

    // Light Rays material + shared uTime advance (works in drawing + Motion playback + video export)
    const raysConfig = {
      ...createDefaultMaterial(),
      color: '#fde68a',
      opacity: 0.85,
      mode: 'glow' as const,
    };
    const raysMat = factory.createMaterial(
      raysConfig,
      'airbrush',
      undefined,
      true,
      false,
      'light-rays',
      1.5,
    ) as THREE.MeshBasicMaterial;
    expect(raysMat).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(raysMat.userData.guratMode).toBe('glow');
    expect(raysMat.userData.guratShaderFx).toBe('light-rays');
    const raysUniforms = raysMat.userData.guratUniforms as GuratMaterialUniforms;
    expect(raysUniforms.uShaderFx.value).toBe(10);

    factory.updateTime(2.75);
    expect(glassUniforms.uTime.value).toBeCloseTo(2.75, 4);
    expect(raysUniforms.uTime.value).toBeCloseTo(2.75, 4);

    // Glass fill polygon material stays translucent with polygonOffset
    const glassFillMat = factory.createFillMaterial(glassConfig);
    expect(glassFillMat.transparent).toBe(true);
    expect(glassFillMat.polygonOffset).toBe(true);
    expect(glassFillMat.userData.guratMode).toBe('glass');

    factory.dispose();
    textures.dispose();
  });

  it('persists glass strokes/fills and glass-prism/light-rays custom brushes across .gurat, .guratbrush, and OBJ+MTL export', () => {
    const customLightBrush: CustomBrushDefinition = {
      id: 'custom-sunbeam-test',
      name: 'Anime Sunbeam',
      category: 'custom',
      builder: 'ribbon',
      grainTextureId: 'airbrush',
      defaultMaterialMode: 'glass',
      shaderFx: 'light-rays',
      shaderSpeed: 1.3,
      defaultSize: 0.18,
      defaultOpacity: 0.84,
      taperStart: 0.2,
      taperEnd: 0.25,
      pressureSizeInfluence: 0.7,
      pressureOpacityInfluence: 0.35,
      isBuiltIn: false,
      createdAt: 1700000000000,
    };

    const brushJson = serializeBrushFile(customLightBrush);
    const parsedBrush = deserializeBrushFile(brushJson);
    expect(parsedBrush.ok).toBe(true);
    if (parsedBrush.ok) {
      expect(parsedBrush.brush.defaultMaterialMode).toBe('glass');
      expect(parsedBrush.brush.shaderFx).toBe('light-rays');
      expect(parsedBrush.brush.shaderSpeed).toBeCloseTo(1.3, 4);
    }

    const project = createDefaultProject('Glass & Sunbeams Test');
    project.environment.bloomEnabled = true;
    project.environment.bloomStrength = 1.15;
    project.customBrushes = [customLightBrush];

    const glassStroke: StrokeData = {
      id: 'stroke-glass-1',
      groupId: project.groups[0].id,
      guideId: null,
      brushId: 'crystal-glass',
      points: [
        { position: [0, 0.5, 0], normal: [0, 0, 1], pressure: 0.8, tilt: [0, 0], t: 0 },
        { position: [1, 1.2, 0], normal: [0, 0, 1], pressure: 0.9, tilt: [0, 0], t: 1 },
      ],
      material: { ...createDefaultMaterial(), color: '#7dd3fc', opacity: 0.88, mode: 'glass' },
      size: 0.088,
      frameIndex: 1,
    };
    const glassFill: FillPolygonData = {
      id: 'fill-glass-1',
      groupId: project.groups[0].id,
      guideId: null,
      canvasId: null,
      canvasLayerId: null,
      planeOrigin: [0, 0, 0],
      planeNormal: [0, 0, 1],
      planeTangent: [1, 0, 0],
      contour: [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      material: { ...createDefaultMaterial(), color: '#bae6fd', opacity: 0.72, mode: 'glass' },
    };
    project.strokes.push(glassStroke);
    project.fills = [glassFill];

    const serialized = serializeGuratProject(project);
    const restored = deserializeGuratProject(serialized);
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.project.strokes[0].material.mode).toBe('glass');
      expect(restored.project.fills?.[0].material.mode).toBe('glass');
      expect(restored.project.customBrushes?.[0].defaultMaterialMode).toBe('glass');
      expect(restored.project.customBrushes?.[0].shaderFx).toBe('light-rays');
      expect(restored.project.environment.bloomEnabled).toBe(true);
      expect(restored.project.environment.bloomStrength).toBeCloseTo(1.15, 2);
    }

    // Verify OBJ + MTL export preserves glass optical properties (Ni 1.5, illum 4, translucent d/Tr)
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.5, 0.5),
      new THREE.MeshStandardMaterial({ color: '#7dd3fc' }),
    );
    const pkg = exportSceneToOBJPackage(
      [glassStroke],
      project.groups,
      (id) => (id === glassStroke.id ? mesh : undefined),
      undefined,
      undefined,
      'glass_study',
    );
    expect(pkg.mtl).toContain('Ks 0.9 0.95 1');
    expect(pkg.mtl).toContain('Ns 250');
    expect(pkg.mtl).toContain('Ni 1.5');
    expect(pkg.mtl).toContain('illum 4');
    expect(pkg.mtl).toContain('d 0.42');
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  });

  it('exposes Glass mode and Bloom Halo quick toggle in ColorMaterialPopover', () => {
    const setMaterialConfig = vi.fn();
    const updateEnvironment = vi.fn();
    const baseSnapshot = useGuratStore.getState().snapshot;

    useGuratStore.setState({
      openPopover: 'color',
      engine: {
        setMaterialConfig,
        updateEnvironment,
        setTool: vi.fn(),
        restyleSelected: vi.fn(),
        previewSelectedStrokesMaterial: vi.fn(),
        setSelectedStrokesMaterial: vi.fn(),
      } as never,
      snapshot: {
        ...baseSnapshot,
        material: { ...createDefaultMaterial(), color: '#38bdf8', mode: 'glass' },
        environment: {
          ...baseSnapshot.environment,
          bloomEnabled: false,
          bloomStrength: 0.75,
        },
      },
    });

    render(<ColorMaterialPopover />);

    const glassBtn = screen.getByRole('button', { name: 'Glass' });
    expect(glassBtn.getAttribute('aria-pressed')).toBe('true');

    const glowBtn = screen.getByRole('button', { name: 'Glow' });
    fireEvent.click(glowBtn);
    expect(setMaterialConfig).toHaveBeenCalledWith({ mode: 'glow' });

    const bloomSwitch = screen.getByRole('switch', { name: 'Bloom Halo' });
    expect(bloomSwitch.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(bloomSwitch);
    expect(updateEnvironment).toHaveBeenCalledWith({ bloomEnabled: true });
  });
});
