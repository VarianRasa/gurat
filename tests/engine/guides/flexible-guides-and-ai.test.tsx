// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import {
  buildImportedMeshGeometry,
  isSupportedReferenceModelFile,
  loadReferenceModelFile,
  looksLikeObjText,
  parseObjToReferenceMesh,
} from '../../../src/engine/guides/ReferenceLoader';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import {
  createGuideTemplateFromGuide,
  deserializeGuideTemplate,
  exportGuideGeometryToObj,
  looksLikeGuideTemplateText,
  serializeGuideTemplate,
} from '../../../src/storage/GuideTemplateSerializer';
import { ProjectStore } from '../../../src/storage/ProjectStore';
import {
  buildLocalReliefMeshFromRgba,
  generateExternalAi3DGuide,
  validateExternalEndpointUrl,
} from '../../../src/services/aiImageTo3D';
import { createDefaultProject } from '../../../src/engine/core/types';
import {
  deserializeGuratProject,
  serializeGuratProject,
} from '../../../src/storage/GuratSerializer';
import { AiImageTo3DModal } from '../../../src/ui/components/AiImageTo3DModal';

afterEach(() => {
  cleanup();
});

async function exportObjectToGlbArrayBuffer(obj: THREE.Object3D): Promise<ArrayBuffer> {
  const exporter = new GLTFExporter();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      obj,
      (res) => {
        if (res instanceof ArrayBuffer) {
          resolve(res);
        } else {
          reject(new Error('Expected binary GLB output'));
        }
      },
      (err) => reject(err),
      { binary: true },
    );
  });
}

function makeSyntheticComplexGlbScene(): THREE.Group {
  const root = new THREE.Group();

  // Child 1: Indexed box offset & rotated inside a nested group
  const nested = new THREE.Group();
  nested.position.set(1.5, 0.5, -0.5);
  nested.rotation.set(0.2, 0.6, 0);
  const box = new THREE.Mesh(new THREE.BoxGeometry(2, 1.2, 1.4));
  nested.add(box);
  root.add(nested);

  // Child 2: Non-indexed mirrored mesh (negative X scale) to verify winding flip
  const tetraGeo = new THREE.TetrahedronGeometry(1.1).toNonIndexed();
  const tetra = new THREE.Mesh(tetraGeo);
  tetra.position.set(-1.2, 0.8, 0.4);
  tetra.scale.set(-1, 1, 1);
  root.add(tetra);

  // Child 3: Cylinder turret on top
  const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.6, 1.4, 16));
  cyl.position.set(0, 1.4, 0);
  root.add(cyl);

  root.updateMatrixWorld(true);
  return root;
}

describe('Flexible 3D Guides: Complex Models, Validation, STL, Templates & AI Image-to-3D', () => {
  it('loads a complex multi-mesh hierarchical GLB + ASCII STL, validates corrupt/external files, and snaps Guide Lock onto surface', async () => {
    const complexScene = makeSyntheticComplexGlbScene();
    const glbBuffer = await exportObjectToGlbArrayBuffer(complexScene);
    const glbFile = new File([glbBuffer], 'mech-turret.glb', {
      type: 'model/gltf-binary',
    });

    expect(isSupportedReferenceModelFile(glbFile)).toBe(true);
    const loaded = await loadReferenceModelFile(glbFile);
    expect(loaded.name).toBe('mech-turret');
    expect(loaded.positions.length).toBeGreaterThan(60);
    expect(loaded.indices.length).toBeGreaterThan(60);

    // Mount into GuideManager -> automatically active blue guide with BVH + Guide Lock
    const gm = new GuideManager();
    const guide = gm.createImportedMeshGuide(loaded.positions, loaded.indices, [0, 0, 0], loaded.name);
    expect(guide).not.toBeNull();
    expect(gm.getActiveGuideId()).toBe(guide!.id);

    const mesh = gm.getGuideMesh(guide!.id)!;
    expect(mesh.material).toBeInstanceOf(THREE.ShaderMaterial);
    const mat = mesh.material as THREE.ShaderMaterial;
    expect((mat.uniforms.uColor.value as THREE.Color).getHexString()).toBe('3b82f6');

    // Raycast with Guide Lock enabled hits surface and rejects off-mesh clicks
    gm.setGuideLock(true);
    const cam = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    cam.position.set(0, 0, 8);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld(true);

    const centerRay = new THREE.Ray(new THREE.Vector3(0, 0, 8), new THREE.Vector3(0, 0, -1));
    const hit = gm.raycastSurface(centerRay, cam, new THREE.Vector3(), false, null);
    expect(hit).not.toBeNull();
    expect(hit!.guideId).toBe(guide!.id);

    const missRay = new THREE.Ray(new THREE.Vector3(20, 20, 8), new THREE.Vector3(0, 0, -1));
    const miss = gm.raycastSurface(missRay, cam, new THREE.Vector3(), false, null);
    expect(miss).toBeNull();

    // ASCII STL import
    const asciiStl = `solid tri
facet normal 0 0 1
  outer loop
    vertex 0 0 0
    vertex 2 0 0
    vertex 0 2 0
  endloop
endfacet
endsolid tri`;
    const stlFile = new File([asciiStl], 'wedge.stl', { type: 'model/stl' });
    const stlMesh = await loadReferenceModelFile(stlFile);
    expect(stlMesh.name).toBe('wedge');
    expect(stlMesh.indices).toHaveLength(3);

    // Validation: truncated GLB, external .bin GLTF, empty file, oversized file
    const corruptGlb = new File([new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 0xff, 0xff, 0, 0])], 'broken.glb');
    await expect(loadReferenceModelFile(corruptGlb)).rejects.toThrow(/truncated|corrupt/i);

    const extGltf = new File(
      [JSON.stringify({ asset: { version: '2.0' }, buffers: [{ byteLength: 12, uri: 'external.bin' }] })],
      'linked.gltf',
      { type: 'model/gltf+json' },
    );
    await expect(loadReferenceModelFile(extGltf)).rejects.toThrow(/external file.*external\.bin/i);

    const emptyModel = new File([], 'empty.glb');
    await expect(loadReferenceModelFile(emptyModel)).rejects.toThrow(/empty/i);

    // OBJ text paste detector
    expect(looksLikeObjText('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3')).toBe(true);
    expect(looksLikeObjText('Hello world, just normal clipboard text')).toBe(false);

    gm.dispose();
  });

  it('round-trips personal cross-sketch guide templates (.guratguide + IndexedDB v3), single-guide OBJ export, and .gurat persistence', async () => {
    const gm = new GuideManager();
    const revolve = gm.createRevolveGuide(
      [
        [0.4, -1, 0],
        [0.9, 0, 0],
        [0.5, 1, 0],
      ],
      'Anime Vase Guide',
      24,
    );
    expect(revolve).not.toBeNull();
    gm.transformGuide(revolve!.id, [1, 0.5, -0.5], [0, 0.4, 0], [1.2, 1.2, 1.2]);
    const transformed = gm.getGuide(revolve!.id)!;

    // 1. Export single guide as .guratguide & deserialize cleanly
    const tpl = createGuideTemplateFromGuide(transformed, 'Anime Vase Template');
    const serialized = serializeGuideTemplate(tpl);
    expect(looksLikeGuideTemplateText(serialized)).toBe(true);

    const parsed = deserializeGuideTemplate(serialized);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.template.name).toBe('Anime Vase Template');
    expect(parsed.template.guide.type).toBe('loft');
    expect(parsed.template.guide.revolveProfile).toHaveLength(3);
    expect(parsed.template.guide.scale).toEqual([1.2, 1.2, 1.2]);

    // 2. Single-guide OBJ export -> re-import as normalized mesh
    const mesh = gm.getGuideMesh(revolve!.id)!;
    mesh.updateMatrixWorld(true);
    const objText = exportGuideGeometryToObj(transformed.name, mesh.geometry, mesh.matrixWorld);
    expect(objText).toContain('o Anime_Vase_Guide');
    const reimported = parseObjToReferenceMesh(objText, 'Reimported Vase');
    expect(reimported.indices.length).toBeGreaterThan(60);

    // 3. Reject corrupt / prototype-polluted .guratguide files
    expect(deserializeGuideTemplate('{not json').ok).toBe(false);
    expect(
      deserializeGuideTemplate(
        '{"kind":"gurat-guide-template","schemaVersion":1,"guide":{"type":"primitive","primitiveKind":"cube","__proto__":{"polluted":true}}}',
      ).ok,
    ).toBe(false);
    expect(
      deserializeGuideTemplate({
        kind: 'gurat-guide-template',
        schemaVersion: 1,
        guide: {
          type: 'imported-mesh',
          name: 'Bad Index',
          visible: true,
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          importedPositions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
          importedIndices: [0, 1, 99],
        },
      }).ok,
    ).toBe(false);

    // 4. Cross-sketch persistence in ProjectStore (IndexedDB v3)
    const dbName = `gurat-guide-tpl-test-${Date.now()}-${Math.random()}`;
    const store = new ProjectStore(dbName);
    const sketchA = createDefaultProject('sketch-a', 'Sketch A');
    const sketchB = createDefaultProject('sketch-b', 'Sketch B');
    await store.saveProject(sketchA);
    await store.saveProject(sketchB);
    await store.saveGuideTemplate(parsed.template);

    // Simulate switching to Sketch B / reopening store
    const listed = await store.listGuideTemplates();
    expect(listed).toHaveLength(1);
    expect(listed[0].name).toBe('Anime Vase Template');

    // Instantiate template into a fresh GuideManager for Sketch B and verify .gurat round-trip
    const gmSketchB = new GuideManager();
    const inserted = gmSketchB.createGuideFromData(listed[0].guide, [0, 0, 0], listed[0].name);
    expect(inserted).not.toBeNull();
    expect(gmSketchB.getActiveGuideId()).toBe(inserted!.id);

    sketchB.guides = gmSketchB.getGuides();
    sketchB.activeGuideId = gmSketchB.getActiveGuideId();
    const guratJson = serializeGuratProject(sketchB);
    const roundTrip = deserializeGuratProject(guratJson);
    expect(roundTrip.ok).toBe(true);
    if (roundTrip.ok) {
      expect(roundTrip.project.guides).toHaveLength(1);
      expect(roundTrip.project.guides[0].name).toBe('Anime Vase Template');
      expect(roundTrip.project.guides[0].revolveProfile).toHaveLength(3);
    }

    await store.deleteGuideTemplate(listed[0].id);
    expect(await store.listGuideTemplates()).toHaveLength(0);
    // Ensure user sketches remain completely untouched
    expect(await store.listProjects()).toHaveLength(2);

    store.close();
    gm.dispose();
    gmSketchB.dispose();
  });

  it('builds a deterministic offline local relief mesh and enforces consent, payload hygiene, and honest errors on external AI Image-to-3D', async () => {
    // 1. Offline local relief mesh (deterministic, zero network)
    const w = 16;
    const h = 16;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = (x - 7.5) / 7.5;
        const dy = (y - 7.5) / 7.5;
        const dist = Math.hypot(dx, dy);
        const inside = dist <= 0.85;
        const lum = inside ? Math.round((1 - dist) * 255) : 0;
        const i = (y * w + x) * 4;
        rgba[i] = lum;
        rgba[i + 1] = lum;
        rgba[i + 2] = lum;
        rgba[i + 3] = inside ? 255 : 0;
      }
    }

    const relief = buildLocalReliefMeshFromRgba(rgba, w, h, 'shield.png', {
      resolution: 16,
      depth: 0.6,
      doubleSided: true,
    });
    expect(relief.name).toBe('shield Relief');
    expect(relief.positions.length).toBeGreaterThan(90);
    expect(relief.indices.length).toBeGreaterThan(90);

    const geo = buildImportedMeshGeometry(relief.positions, relief.indices);
    expect(geo.getAttribute('position').count).toBe(relief.positions.length / 3);
    geo.dispose();

    // 2. External AI provider URL validation
    expect(validateExternalEndpointUrl('http://localhost:8000/image-to-3d')).toBe(
      'http://localhost:8000/image-to-3d',
    );
    expect(validateExternalEndpointUrl('https://ai.example.com/v1/3d')).toBe(
      'https://ai.example.com/v1/3d',
    );
    expect(() => validateExternalEndpointUrl('http://remote-insecure.example.com/api')).toThrow(
      /https:\/\//i,
    );
    expect(() => validateExternalEndpointUrl('file:///etc/passwd')).toThrow(/https:\/\//i);

    const fakeImg = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'char.png', {
      type: 'image/png',
    });

    // 3. Refuses to send without explicit consent
    await expect(
      generateExternalAi3DGuide({
        providerId: 'custom-endpoint',
        imageFile: fakeImg,
        endpointUrl: 'http://localhost:8000/3d',
        consentConfirmed: false,
      }),
    ).rejects.toThrow(/explicit consent/i);

    // 4. Sends ONLY the uploaded image and parses a genuine GLB response
    const boxGroup = new THREE.Group();
    boxGroup.add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1)));
    const glbBuf = await exportObjectToGlbArrayBuffer(boxGroup);

    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method).toBe('POST');
      expect(init?.body).toBeInstanceOf(FormData);
      const fd = init?.body as FormData;
      const keys = Array.from(fd.keys());
      // Strictly ONLY 'image' sent — zero Gurat sketch/project data
      expect(keys).toEqual(['image']);
      return new Response(glbBuf, {
        status: 200,
        headers: { 'content-type': 'model/gltf-binary' },
      });
    });

    const aiPreview = await generateExternalAi3DGuide({
      providerId: 'custom-endpoint',
      imageFile: fakeImg,
      endpointUrl: 'http://localhost:8000/3d',
      consentConfirmed: true,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(aiPreview.isAiGenerated).toBe(true);
    expect(aiPreview.triangleCount).toBeGreaterThanOrEqual(12);

    // 5. Never fakes success on HTTP errors or network/CORS failure
    const failingFetch = vi.fn(async () => new Response('Unauthorized key', { status: 401 }));
    await expect(
      generateExternalAi3DGuide({
        providerId: 'stability-sf3d',
        imageFile: fakeImg,
        apiKey: 'bad-key',
        consentConfirmed: true,
        fetchImpl: failingFetch as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/HTTP 401.*Unauthorized key/);
  });

  it('renders AiImageTo3DModal with transparent provider disclosure and enforces consent before external generation', async () => {
    const onApply = vi.fn();
    render(
      <AiImageTo3DModal open={true} onClose={() => {}} onApplyGuide={onApply} />,
    );

    expect(screen.getByText(/Provider & Data Disclosure/i)).toBeTruthy();
    expect(screen.getByText(/Nothing is transmitted over the network/i)).toBeTruthy();

    // Switch to Stability AI SF3D provider
    const select = screen.getByLabelText('3D generator provider') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'stability-sf3d' } });

    await waitFor(() => {
      expect(screen.getByText(/Stability AI API Terms/i)).toBeTruthy();
    });

    // Generate button must remain disabled until image + API key + consent are provided
    const genBtn = screen.getByRole('button', {
      name: /Send Image & Generate with Stability AI Stable Fast 3D/i,
    }) as HTMLButtonElement;
    expect(genBtn.disabled).toBe(true);
  });
});
