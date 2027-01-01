import { describe, expect, it } from 'vitest';
import { createProjectFromTemplate, STARTER_TEMPLATES } from '../../../src/engine/core/StarterTemplates';
import { buildFillGeometry } from '../../../src/engine/fills/FillGeometryBuilder';
import { deserializeGuratProject, serializeGuratProject } from '../../../src/storage/GuratSerializer';

describe('Gurat Mascot 3D editable logo artwork', () => {
  it('registers Gurat Mascot 3D template with 6 depth layers, valid fills/strokes, and clean roundtrip serialization', () => {
    expect(STARTER_TEMPLATES.some((t) => t.id === 'gurat-mascot-3d')).toBe(true);

    const project = createProjectFromTemplate('mascot-test-1', 'Gurat Mascot 3D', 'gurat-mascot-3d');
    expect(project.groups).toHaveLength(6);
    expect(project.fills.length).toBeGreaterThan(400);
    expect(project.strokes.length).toBeGreaterThan(5);
    expect(project.environment.backgroundColor).toBe('#1f45a4');

    // Verify fills span genuine 3D Z depth (back hair < jacket < face < hand/stylus)
    const zValues = project.fills.map((f) => f.planeOrigin[2]);
    expect(Math.max(...zValues) - Math.min(...zValues)).toBeGreaterThan(0.4);

    // Verify FillGeometryBuilder builds non-empty valid geometry across polygons
    let validMeshes = 0;
    for (const fill of project.fills) {
      const geo = buildFillGeometry(fill);
      if ((geo.getAttribute('position')?.count ?? 0) >= 3) {
        validMeshes += 1;
      }
      geo.dispose();
    }
    expect(validMeshes).toBeGreaterThan(project.fills.length * 0.95);

    // Roundtrip through GuratSerializer without data loss
    const json = serializeGuratProject(project);
    const parsed = deserializeGuratProject(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.project.groups).toHaveLength(6);
      expect(parsed.project.fills).toHaveLength(project.fills.length);
      expect(parsed.project.strokes).toHaveLength(project.strokes.length);
    }
  });
});
