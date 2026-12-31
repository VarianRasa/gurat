import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, fireEvent, screen, waitFor } from '@testing-library/react';
import * as THREE from 'three';
import {
  createDefaultMaterial,
  createDefaultProject,
  type FillPolygonData,
  type FillTextureConfig,
  type ReferenceSwatchItem,
} from '../../../src/engine/core/types';
import {
  computeFillTextureUv,
  rgbToHex,
  sampleHexFromTextureAtUv,
  validateImageDataUrl,
  validateReferenceImageFile,
} from '../../../src/engine/utils/ImagePixelSampler';
import { buildFillGeometry } from '../../../src/engine/fills/FillGeometryBuilder';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import { BrushTextureFactory } from '../../../src/engine/brushes/BrushTextureFactory';
import { StrokeMaterialFactory } from '../../../src/engine/brushes/StrokeMaterialFactory';
import {
  deserializeGuratProject,
  serializeGuratProject,
} from '../../../src/storage/GuratSerializer';
import { ReferenceBoardTray } from '../../../src/ui/components/ReferenceBoardTray';
import { useGuratStore } from '../../../src/ui/store/useGuratStore';

// Valid minimal 1x1 PNG data URLs (synthetic assets, zero external files)
const SYNTHETIC_BROWN_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mOYO3fuPwAGhQLG+1pK9QAAAABJRU5ErkJggg==';
const SYNTHETIC_WOOD_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mN8w8DwHwAEOgH/g4x9AAAAAElFTkSuQmCC';
const SYNTHETIC_TILE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEAQH/4o0hAAAAAElFTkSuQmCC';

describe('Reference Board, 3D Reference Pixel Eyedropper, and 3D Textured Fills', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('samples exact pixel colors from 3D reference-image guide planes via raycast + UV (reproducing & fixing the #1E293B bug)', () => {
    const guides = new GuideManager();
    const guide = guides.createReferenceImageGuide(SYNTHETIC_BROWN_PNG, 1.5, [0, 0, 0], 'Room Photo', 1.0);
    expect(guide.type).toBe('reference-image');

    // Inject a deterministic 2x2 RGBA DataTexture onto the guide mesh (brown left, teal right)
    const rgba = new Uint8Array([
      139, 90, 43, 255,   32, 160, 180, 255,
      139, 90, 43, 255,   32, 160, 180, 255,
    ]);
    const tex = new THREE.DataTexture(rgba, 2, 2, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.flipY = false;
    tex.needsUpdate = true;

    const internalEntry = (guides as unknown as { entries: Map<string, { texture: THREE.Texture | null; material: THREE.MeshBasicMaterial }> }).entries.get(guide.id);
    expect(internalEntry).toBeDefined();
    internalEntry!.texture = tex;
    internalEntry!.material.map = tex;

    // Raycast left side (brown pixel) and right side (teal pixel) of the 3D reference plane
    const rayLeft = new THREE.Ray(new THREE.Vector3(-1.0, 0, 5), new THREE.Vector3(0, 0, -1));
    const hitLeft = guides.pickReferenceImageAtRay(rayLeft);
    expect(hitLeft).not.toBeNull();
    expect(hitLeft!.guideId).toBe(guide.id);

    const sampledLeft = sampleHexFromTextureAtUv(
      hitLeft!.texture,
      hitLeft!.uv.x,
      hitLeft!.uv.y,
      hitLeft!.dataUrl,
      false,
    );
    expect(sampledLeft).toBe(rgbToHex(139, 90, 43)); // #8b5a2b, NOT stuck on #1e293b!

    const rayRight = new THREE.Ray(new THREE.Vector3(1.0, 0, 5), new THREE.Vector3(0, 0, -1));
    const hitRight = guides.pickReferenceImageAtRay(rayRight);
    expect(hitRight).not.toBeNull();
    const sampledRight = sampleHexFromTextureAtUv(
      hitRight!.texture,
      hitRight!.uv.x,
      hitRight!.uv.y,
      hitRight!.dataUrl,
      false,
    );
    expect(sampledRight).toBe(rgbToHex(32, 160, 180)); // #20a0b4

    tex.dispose();
    guides.dispose();
  });

  it('maps image textures onto closed 3D fills with planar UV scale, rotation, offset, tile vs stretch, and keeps geometry locked in 3D space', () => {
    const baseFill: FillPolygonData = {
      id: 'fill-wall-1',
      groupId: 'group-1',
      guideId: null,
      canvasId: null,
      canvasLayerId: null,
      planeOrigin: [0, 0, -2],
      planeNormal: [0, 0, 1],
      planeTangent: [1, 0, 0],
      contour: [
        [-2, -1],
        [2, -1],
        [2, 1],
        [-2, 1],
      ],
      material: { ...createDefaultMaterial(), color: '#1e293b', opacity: 1, mode: 'shaded' },
      texture: {
        imageDataUrl: SYNTHETIC_WOOD_PNG,
        name: 'Oak Wood',
        fit: 'stretch',
        scale: 1,
        rotation: 0,
        offset: [0, 0],
      },
    };

    const geoStretch = buildFillGeometry(baseFill);
    const uvStretch = geoStretch.getAttribute('uv');
    expect(uvStretch.count).toBe(4);
    // Stretch covers full 0..1 across the 4x2 wall
    expect(uvStretch.getX(0)).toBeCloseTo(0, 4);
    expect(uvStretch.getY(0)).toBeCloseTo(0, 4);
    expect(uvStretch.getX(2)).toBeCloseTo(1, 4);
    expect(uvStretch.getY(2)).toBeCloseTo(1, 4);

    // Rotate 90 deg + scale 2x + offset [0.25, -0.1] produces distinct transformed UVs
    const rotatedFill: FillPolygonData = {
      ...baseFill,
      texture: {
        ...baseFill.texture!,
        fit: 'tile',
        scale: 2,
        rotation: Math.PI / 2,
        offset: [0.25, -0.1],
      },
    };
    const geoRotated = buildFillGeometry(rotatedFill);
    const uvRotated = geoRotated.getAttribute('uv');
    expect(uvRotated.getX(0)).not.toBeCloseTo(uvStretch.getX(0), 2);
    expect(uvRotated.getY(0)).not.toBeCloseTo(uvStretch.getY(0), 2);

    // Helper math sanity check
    const [u0, v0] = computeFillTextureUv(
      0,
      0,
      { minU: -2, maxU: 2, minV: -1, maxV: 1 },
      { fit: 'stretch', scale: 1, rotation: 0, offset: [0.1, -0.2] },
    );
    expect(u0).toBeCloseTo(0.6, 4);
    expect(v0).toBeCloseTo(0.3, 4);

    // Material binds mapped texture with neutral white tint so image colors are never darkened by #1e293b
    const textures = new BrushTextureFactory();
    const materials = new StrokeMaterialFactory(textures);
    const mat = materials.createFillMaterial(
      baseFill.material,
      SYNTHETIC_WOOD_PNG,
      true,
    ) as THREE.MeshStandardMaterial;
    expect(mat.map).toBeInstanceOf(THREE.Texture);
    expect(mat.map!.wrapS).toBe(THREE.RepeatWrapping);
    expect(mat.color.getHexString()).toBe('ffffff');
    expect(mat.userData.guratFillTextureUrl).toBe(SYNTHETIC_WOOD_PNG);

    geoStretch.dispose();
    geoRotated.dispose();
    materials.dispose();
    textures.dispose();
  });

  it('persists textured fills and referenceSwatches across .gurat v3 serialization and rejects invalid image inputs honestly', () => {
    expect(validateImageDataUrl('data:text/plain;base64,SGVsbG8=').ok).toBe(false);
    expect(validateReferenceImageFile({ name: 'notes.txt', type: 'text/plain', size: 120 }).ok).toBe(false);
    expect(validateReferenceImageFile({ name: 'huge.png', type: 'image/png', size: 20 * 1024 * 1024 }).ok).toBe(false);
    expect(validateReferenceImageFile({ name: 'wood.png', type: 'image/png', size: 4096 }).ok).toBe(true);

    const project = createDefaultProject('Room Texture Study');
    const swatches: ReferenceSwatchItem[] = [
      { id: 'sw-1', name: 'Room Photo', imageDataUrl: SYNTHETIC_BROWN_PNG, aspect: 1.5, kind: 'reference' },
      { id: 'sw-2', name: 'Oak Wood', imageDataUrl: SYNTHETIC_WOOD_PNG, aspect: 1, kind: 'texture' },
      { id: 'sw-3', name: 'Ceramic Tile', imageDataUrl: SYNTHETIC_TILE_PNG, aspect: 1, kind: 'texture' },
    ];
    project.referenceSwatches = swatches;
    project.fills.push({
      id: 'fill-floor-1',
      groupId: project.groups[0].id,
      guideId: null,
      canvasId: null,
      canvasLayerId: null,
      planeOrigin: [0, 0, 0],
      planeNormal: [0, 1, 0],
      planeTangent: [1, 0, 0],
      contour: [
        [-2, -2],
        [2, -2],
        [2, 2],
        [-2, 2],
      ],
      material: createDefaultMaterial(),
      texture: {
        imageDataUrl: SYNTHETIC_WOOD_PNG,
        name: 'Oak Wood',
        fit: 'tile',
        scale: 1.5,
        rotation: 0.7854,
        offset: [0.2, -0.15],
      },
    });

    const json = serializeGuratProject(project);
    const parsed = deserializeGuratProject(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.project.referenceSwatches).toHaveLength(3);
      expect(parsed.project.referenceSwatches?.[0].kind).toBe('reference');
      expect(parsed.project.referenceSwatches?.[1].kind).toBe('texture');
      const restoredTex = parsed.project.fills[0].texture;
      expect(restoredTex).toBeDefined();
      expect(restoredTex!.name).toBe('Oak Wood');
      expect(restoredTex!.fit).toBe('tile');
      expect(restoredTex!.scale).toBeCloseTo(1.5, 3);
      expect(restoredTex!.rotation).toBeCloseTo(0.7854, 3);
      expect(restoredTex!.offset[0]).toBeCloseTo(0.2, 3);
      expect(restoredTex!.offset[1]).toBeCloseTo(-0.15, 3);
    }
  });

  it('renders ReferenceBoardTray with distinct 3D Ref vs Texture badges, pixel sampling mode, fill texture arming, transform sliders, and invalid-file alert', async () => {
    const setActiveFillTexture = vi.fn();
    const updateFillTexture = vi.fn();
    const setTool = vi.fn();
    const pickColorFromReferenceSwatch = vi.fn().mockResolvedValue('#8b5a2b');
    const placeReferenceSwatchIn3D = vi.fn();
    const deleteReferenceSwatch = vi.fn();

    const activeTex: FillTextureConfig = {
      imageDataUrl: SYNTHETIC_WOOD_PNG,
      name: 'Oak Wood',
      fit: 'tile',
      scale: 1,
      rotation: 0,
      offset: [0, 0],
    };

    const baseSnapshot = useGuratStore.getState().snapshot;
    useGuratStore.setState({
      referenceBoardOpen: true,
      engine: {
        setActiveFillTexture,
        updateFillTexture,
        setTool,
        pickColorFromReferenceSwatch,
        placeReferenceSwatchIn3D,
        deleteReferenceSwatch,
      } as never,
      snapshot: {
        ...baseSnapshot,
        activeFillTexture: activeTex,
        activeEditFillId: 'fill-wall-1',
        activeEditFillTexture: activeTex,
        referenceSwatches: [
          { id: 'sw-1', name: 'Room Photo', imageDataUrl: SYNTHETIC_BROWN_PNG, aspect: 1.5, kind: 'reference' },
          { id: 'sw-2', name: 'Oak Wood', imageDataUrl: SYNTHETIC_WOOD_PNG, aspect: 1, kind: 'texture' },
          { id: 'sw-3', name: 'Stone Tile', imageDataUrl: SYNTHETIC_TILE_PNG, aspect: 1, kind: 'texture' },
        ],
      },
    });

    render(<ReferenceBoardTray />);

    // Clear visual distinction between 3D Ref and Texture swatches
    expect(screen.getByText('3D Ref')).toBeTruthy();
    expect(screen.getAllByText('Texture')).toHaveLength(2);

    // Swap selected fill texture by clicking Stone Tile swatch
    fireEvent.click(screen.getByRole('button', { name: 'Use Stone Tile as 3D fill texture' }));
    expect(updateFillTexture).toHaveBeenCalledWith(
      'fill-wall-1',
      expect.objectContaining({ imageDataUrl: SYNTHETIC_TILE_PNG, name: 'Stone Tile' }),
    );

    // Toggle Pick Color mode and sample from Room Photo thumbnail
    fireEvent.click(screen.getByRole('button', { name: /Pick Color/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Sample color from Room Photo' }));
    await waitFor(() => {
      expect(pickColorFromReferenceSwatch).toHaveBeenCalledWith(
        SYNTHETIC_BROWN_PNG,
        expect.any(Number),
        expect.any(Number),
      );
    });

    // Adjust Texture Scale and Stretch mode
    fireEvent.click(screen.getByRole('button', { name: 'stretch' }));
    expect(updateFillTexture).toHaveBeenCalledWith(
      'fill-wall-1',
      expect.objectContaining({ fit: 'stretch' }),
    );
    fireEvent.change(screen.getByLabelText('Texture Scale'), { target: { value: '2.5' } });
    expect(updateFillTexture).toHaveBeenCalledWith(
      'fill-wall-1',
      expect.objectContaining({ scale: 2.5 }),
    );

    // Reject invalid non-image upload with honest role="alert"
    const fileInput = screen.getByLabelText('Upload reference or texture image');
    const badFile = new File(['not an image'], 'broken.txt', { type: 'text/plain' });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    const alertEl = await screen.findByRole('alert');
    expect(alertEl.textContent).toMatch(/Unsupported image file/i);
  });
});
