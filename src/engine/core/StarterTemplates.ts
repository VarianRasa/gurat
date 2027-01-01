import {
  createDefaultProject,
  type CanvasPlaneData,
  type GuratProject,
  type Vec3,
} from './types';
import { createPortalFrameArtwork } from '../fills/FillGeometryBuilder';
import { applyGuratMascotArtwork } from './GuratMascotArtwork';

export type StarterTemplateId =
  | 'blank-3d'
  | 'sketchbook-studio'
  | 'isometric-room'
  | 'shadow-box-stage'
  | 'cafe-4x6'
  | 'gurat-mascot-3d';

export interface StarterTemplateSpec {
  id: StarterTemplateId;
  name: string;
  subtitle: string;
  accentColor: string;
  previewKind: StarterTemplateId;
}

export const STARTER_TEMPLATES: readonly StarterTemplateSpec[] = Object.freeze([
  Object.freeze({
    id: 'blank-3d',
    name: 'Blank 3D Stage',
    subtitle: 'Clean view-aligned stage ready for freehand 3D drawing',
    accentColor: '#64748b',
    previewKind: 'blank-3d',
  }),
  Object.freeze({
    id: 'sketchbook-studio',
    name: 'Sketchbook Studio',
    subtitle: 'Warm cream paper with laid fibers and soft lighting',
    accentColor: '#c28e5c',
    previewKind: 'sketchbook-studio',
  }),
  Object.freeze({
    id: 'isometric-room',
    name: 'Isometric Corner',
    subtitle: 'Dot-grid backdrop with two perpendicular room walls',
    accentColor: '#4f86c6',
    previewKind: 'isometric-room',
  }),
  Object.freeze({
    id: 'shadow-box-stage',
    name: 'Shadow Box Stage',
    subtitle: 'Dark slate diorama with portal window, backdrop, and warm light',
    accentColor: '#e09f3e',
    previewKind: 'shadow-box-stage',
  }),
  Object.freeze({
    id: 'cafe-4x6',
    name: 'Kedai 4x6 m Study',
    subtitle: 'Calibrated 4 x 6 m floorplan sheet for architecture, interior & tour',
    accentColor: '#0ea5e9',
    previewKind: 'cafe-4x6',
  }),
  Object.freeze({
    id: 'gurat-mascot-3d',
    name: 'Gurat Mascot 3D',
    subtitle: 'Layered editable 3D portrait built from native strokes & fills for logo export',
    accentColor: '#1f45a4',
    previewKind: 'gurat-mascot-3d',
  }),
]);

function makeWallCanvas(opts: {
  id: string;
  name: string;
  position: Vec3;
  rotation: Vec3;
  width: number;
  height: number;
  isPortalFrame?: boolean;
}): CanvasPlaneData {
  const layerId = `${opts.id}-layer-1`;
  const canvas: CanvasPlaneData = {
    id: opts.id,
    name: opts.name,
    visible: true,
    locked: false,
    position: opts.position,
    rotation: opts.rotation,
    scale: [1, 1, 1],
    width: opts.width,
    height: opts.height,
    clipToBounds: false,
    layers: [
      {
        id: layerId,
        name: 'Layer 1',
        visible: true,
        locked: false,
        opacity: 1,
        isReference: false,
      },
    ],
    activeLayerId: layerId,
  };
  if (opts.isPortalFrame) {
    canvas.isPortalFrame = true;
  }
  return canvas;
}

export function createProjectFromTemplate(
  id: string,
  name: string,
  templateId: StarterTemplateId,
): GuratProject {
  const project = createDefaultProject(id, name);

  switch (templateId) {
    case 'blank-3d':
      return project;

    case 'sketchbook-studio':
      project.defaultPlaneMode = 'view';
      project.environment = {
        ...project.environment,
        presetId: 'warm-sketch',
        backgroundColor: '#f4efe6',
        gridOpacity: 0.32,
        lightAzimuth: Math.PI / 5,
        lightElevation: (Math.PI * 5) / 14,
        surfaceTexture: 'sketchbook',
        paperGrainEnabled: true,
        paperGrainIntensity: 0.24,
      };
      return project;

    case 'isometric-room':
      project.defaultPlaneMode = 'view';
      project.activeCanvasId = null;
      project.environment = {
        ...project.environment,
        presetId: 'soft-mist',
        backgroundColor: '#e8edf2',
        gridOpacity: 0.3,
        lightAzimuth: Math.PI / 3,
        lightElevation: Math.PI / 3,
        surfaceTexture: 'dot-grid',
        paperGrainEnabled: true,
        paperGrainIntensity: 0.22,
      };
      project.camera = {
        target: [0, 1.5, 0],
        azimuth: Math.PI / 4,
        polar: Math.PI / 3,
        distance: 11,
        fov: project.camera.fov,
      };
      project.canvases = [
        makeWallCanvas({
          id: 'canvas-1',
          name: 'Back Wall',
          position: [0, 2, -2.5],
          rotation: [0, 0, 0],
          width: 5,
          height: 4,
        }),
        makeWallCanvas({
          id: 'canvas-2',
          name: 'Left Wall',
          position: [-2.5, 2, 0],
          rotation: [0, Math.PI / 2, 0],
          width: 5,
          height: 4,
        }),
      ];
      return project;

    case 'shadow-box-stage': {
      project.defaultPlaneMode = 'view';
      project.activeCanvasId = null;
      project.environment = {
        ...project.environment,
        presetId: 'dark-slate',
        backgroundColor: '#1e2430',
        gridOpacity: 0.28,
        surfaceTexture: 'watercolor',
        paperGrainEnabled: true,
        paperGrainIntensity: 0.18,
        bloomEnabled: true,
        bloomStrength: 0.65,
      };
      project.camera = {
        target: [0, 1.6, 0],
        azimuth: 0.24,
        polar: 1.42,
        distance: 8.5,
        fov: project.camera.fov,
      };

      const portal = makeWallCanvas({
        id: 'canvas-1',
        name: 'Portal Frame',
        position: [0, 1.6, 1.2],
        rotation: [0, 0, 0],
        width: 3.2,
        height: 3.2,
        isPortalFrame: true,
      });
      const backdrop = makeWallCanvas({
        id: 'canvas-2',
        name: 'Backdrop',
        position: [0, 1.6, -1.5],
        rotation: [0, 0, 0],
        width: 4,
        height: 3.2,
      });
      const artwork = createPortalFrameArtwork({
        canvasId: portal.id,
        layerId: portal.activeLayerId,
        groupId: project.activeGroupId,
        backgroundColor: '#1e2430',
        borderColor: '#64748b',
        outerSize: 3.2,
        holeSize: 2.0,
        fillId: 'fill-portal-1',
        borderStrokeId: 'stroke-portal-1',
      });

      project.canvases = [portal, backdrop];
      project.fills = [artwork.fill];
      project.strokes = [artwork.borderStroke];
      project.lights = [
        {
          id: 'light-1',
          name: 'Warm Stage Light',
          kind: 'point',
          visible: true,
          position: [0, 2.8, 0.2],
          color: '#ffd28a',
          intensity: 3.2,
          distance: 10,
          castGroundPool: true,
        },
      ];
      return project;
    }

    case 'cafe-4x6': {
      project.defaultPlaneMode = 'ground';
      project.environment = {
        ...project.environment,
        presetId: 'paper-white',
        backgroundColor: '#f8fafc',
        surfaceTexture: 'blueprint',
        paperGrainEnabled: true,
        paperGrainIntensity: 0.12,
      };
      project.measurement = {
        calibrated: true,
        metersPerWorldUnit: 0.5,
        displayUnit: 'm',
        referenceOrigin: [0, 0, 0],
      };
      const floorPlan = makeWallCanvas({
        id: 'canvas-floor-4x6',
        name: 'Denah 4x6 m',
        position: [0, 0, 0],
        rotation: [-Math.PI / 2, 0, 0],
        width: 8,
        height: 12,
      });
      project.canvases = [floorPlan];
      project.activeCanvasId = floorPlan.id;
      project.camera = {
        target: [0, 0, 0],
        azimuth: 0,
        polar: 0.08,
        distance: 15,
        fov: project.camera.fov,
      };
      return project;
    }

    case 'gurat-mascot-3d':
      return applyGuratMascotArtwork(project);
  }
}
