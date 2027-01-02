import type { GuratCommandExecutor, ToolCallResult } from '../engine/ai/types';
import type { TranslationKey } from '../i18n';

export type OfflineArtRecipeId =
  | 'isometric-room-3d'
  | 'layered-2d-poster'
  | 'warm-studio-lighting'
  | 'sculpt-mascot-stage';

export interface OfflineArtRecipeSpec {
  id: OfflineArtRecipeId;
  titleKey: TranslationKey;
  descriptionKey: TranslationKey;
  stepCount: number;
}

interface BatchStep {
  tool: string;
  args: Record<string, unknown>;
}

let recipeRunSeq = 0;

function makeRecipeSuffix(): string {
  recipeRunSeq = (recipeRunSeq + 1) % 1_000_000;
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 6)
      : Math.random().toString(36).slice(2, 8);
  return `${recipeRunSeq.toString(36)}-${rand}`;
}

const RECIPE_BUILDERS: Record<
  OfflineArtRecipeId,
  { label: string; steps: () => BatchStep[] }
> = {
  'isometric-room-3d': {
    label: 'Offline: Isometric Room 3D',
    steps: () => {
      const suffix = makeRecipeSuffix();
      const groupId = `grp-offline-iso-room-${suffix}`;
      const tableId = `asset-offline-table-${suffix}`;
      const chairId = `asset-offline-chair-${suffix}`;
      const plantId = `asset-offline-plant-${suffix}`;
      const lampLightId = `light-offline-iso-lamp-${suffix}`;
      return [
        {
          tool: 'manage_canvases_and_layers',
          args: {
            action: 'create_group',
            groupId,
            name: 'Isometric Room',
            color: '#d97706',
          },
        },
        {
          tool: 'create_fill_regions',
          args: {
            groupId,
            fills: [
              {
                planeOrigin: [0, 0, 0],
                planeNormal: [0, 1, 0],
                planeTangent: [1, 0, 0],
                contour: [
                  [-2.2, -2.2],
                  [2.2, -2.2],
                  [2.2, 2.2],
                  [-2.2, 2.2],
                ],
                color: '#e5d5bc',
                opacity: 1,
                mode: 'shaded',
              },
              {
                planeOrigin: [0, 1.4, -2.2],
                planeNormal: [0, 0, 1],
                planeTangent: [1, 0, 0],
                contour: [
                  [-2.2, -1.4],
                  [2.2, -1.4],
                  [2.2, 1.4],
                  [-2.2, 1.4],
                ],
                color: '#f5efe4',
                opacity: 1,
                mode: 'shaded',
              },
              {
                planeOrigin: [-2.2, 1.4, 0],
                planeNormal: [1, 0, 0],
                planeTangent: [0, 0, -1],
                contour: [
                  [-2.2, -1.4],
                  [2.2, -1.4],
                  [2.2, 1.4],
                  [-2.2, 1.4],
                ],
                color: '#ebe2d3',
                opacity: 1,
                mode: 'shaded',
              },
            ],
          },
        },
        {
          tool: 'draw_shapes',
          args: {
            groupId,
            shapes: [
              {
                kind: 'circle',
                center: [0.3, 0.015, 0.4],
                normal: [0, 1, 0],
                radius: 1.1,
                segments: 36,
                color: '#8c6d53',
                fillColor: '#c8b094',
                size: 0.03,
                createStroke: true,
                createFill: true,
              },
              {
                kind: 'rectangle',
                center: [0.2, 1.65, -2.18],
                normal: [0, 0, 1],
                width: 1.6,
                height: 1.0,
                color: '#475569',
                fillColor: '#dbeafe',
                size: 0.035,
                createStroke: true,
                createFill: true,
              },
            ],
          },
        },
        {
          tool: 'draw_strokes',
          args: {
            groupId,
            strokes: [
              {
                points: [
                  [-2.2, 0, -2.2],
                  [-2.2, 2.8, -2.2],
                ],
                color: '#3f362d',
                size: 0.035,
              },
              {
                points: [
                  [-2.2, 2.8, -2.2],
                  [2.2, 2.8, -2.2],
                ],
                color: '#3f362d',
                size: 0.03,
              },
              {
                points: [
                  [-2.2, 2.8, -2.2],
                  [-2.2, 2.8, 2.2],
                ],
                color: '#3f362d',
                size: 0.03,
              },
              {
                points: [
                  [-2.2, 0, -2.2],
                  [2.2, 0, -2.2],
                  [2.2, 0, 2.2],
                  [-2.2, 0, 2.2],
                  [-2.2, 0, -2.2],
                ],
                color: '#3f362d',
                size: 0.03,
              },
              {
                points: [
                  [-0.6, 1.65, -2.17],
                  [1.0, 1.65, -2.17],
                ],
                color: '#475569',
                size: 0.025,
              },
              {
                points: [
                  [0.2, 1.15, -2.17],
                  [0.2, 2.15, -2.17],
                ],
                color: '#475569',
                size: 0.025,
              },
            ],
          },
        },
        {
          tool: 'manage_volumes_and_assets',
          args: {
            action: 'place_asset',
            id: tableId,
            definitionId: 'asset-cafe-table',
            name: 'Study Table',
            position: [0.3, 0, 0.2],
            groupId,
          },
        },
        {
          tool: 'manage_volumes_and_assets',
          args: {
            action: 'place_asset',
            id: chairId,
            definitionId: 'asset-cafe-chair',
            name: 'Study Chair',
            position: [-0.45, 0, 0.55],
            rotation: [0, 0.85, 0],
            groupId,
          },
        },
        {
          tool: 'manage_volumes_and_assets',
          args: {
            action: 'place_asset',
            id: plantId,
            definitionId: 'asset-potted-plant',
            name: 'Corner Plant',
            position: [-1.55, 0, -1.5],
            groupId,
          },
        },
        {
          tool: 'set_environment_and_lights',
          args: {
            backgroundColor: '#f0e9dc',
            showGrid: true,
            gridOpacity: 0.22,
            shadowsEnabled: true,
            surfaceTexture: 'sketchbook',
            lightAzimuth: 0.85,
            lightElevation: 0.9,
            lightAction: 'add',
            lightId: lampLightId,
            lightName: 'Warm Room Lamp',
            lightKind: 'point',
            lightPosition: [1.3, 2.1, 0.8],
            lightColor: '#ffd4a0',
            lightIntensity: 3.4,
            lightDistance: 12,
          },
        },
        {
          tool: 'set_camera',
          args: {
            preset: 'iso',
            target: [0, 1.0, 0],
            distance: 8.8,
          },
        },
      ];
    },
  },

  'layered-2d-poster': {
    label: 'Offline: Layered 2D Poster',
    steps: () => {
      const suffix = makeRecipeSuffix();
      const canvasId = `canvas-offline-poster-${suffix}`;
      const bgLayerId = `layer-offline-poster-bg-${suffix}`;
      const inkLayerId = `layer-offline-poster-ink-${suffix}`;
      return [
        {
          tool: 'manage_canvases_and_layers',
          args: {
            action: 'create_canvas',
            canvasId,
            layerId: bgLayerId,
            name: 'Layered Poster',
            position: [0, 1.5, 0],
            width: 4,
            height: 5,
            clipToBounds: true,
          },
        },
        {
          tool: 'manage_canvases_and_layers',
          args: {
            action: 'add_layer',
            canvasId,
            layerId: inkLayerId,
            name: 'Ink Linework',
            opacity: 1,
          },
        },
        {
          tool: 'create_fill_regions',
          args: {
            canvasId,
            canvasLayerId: bgLayerId,
            fills: [
              {
                planeOrigin: [0, 1.5, -0.04],
                planeNormal: [0, 0, 1],
                planeTangent: [1, 0, 0],
                contour: [
                  [-2.0, -2.5],
                  [2.0, -2.5],
                  [2.0, 2.5],
                  [-2.0, 2.5],
                ],
                color: '#2d3a54',
                opacity: 1,
                mode: 'shadeless',
              },
              {
                planeOrigin: [0, 1.5, -0.02],
                planeNormal: [0, 0, 1],
                planeTangent: [1, 0, 0],
                contour: [
                  [-2.0, -2.5],
                  [2.0, -2.5],
                  [2.0, 0.2],
                  [1.1, 0.85],
                  [0.2, 0.15],
                  [-0.85, 1.05],
                  [-2.0, -0.15],
                ],
                color: '#526583',
                opacity: 1,
                mode: 'shadeless',
              },
              {
                planeOrigin: [0, 1.5, 0.0],
                planeNormal: [0, 0, 1],
                planeTangent: [1, 0, 0],
                contour: [
                  [-2.0, -2.5],
                  [2.0, -2.5],
                  [2.0, -0.8],
                  [0.9, -0.2],
                  [-0.25, -0.95],
                  [-1.3, -0.35],
                  [-2.0, -0.75],
                ],
                color: '#1e293b',
                opacity: 1,
                mode: 'shadeless',
              },
            ],
          },
        },
        {
          tool: 'draw_shapes',
          args: {
            canvasId,
            canvasLayerId: inkLayerId,
            shapes: [
              {
                kind: 'circle',
                center: [0.65, 2.75, 0.015],
                normal: [0, 0, 1],
                radius: 0.58,
                segments: 40,
                color: '#fde68a',
                fillColor: '#f59e0b',
                size: 0.03,
                mode: 'glow',
                createStroke: true,
                createFill: true,
              },
              {
                kind: 'rectangle',
                center: [0, 1.5, 0.03],
                normal: [0, 0, 1],
                width: 3.76,
                height: 4.76,
                color: '#f8fafc',
                size: 0.025,
                createStroke: true,
                createFill: false,
              },
            ],
          },
        },
        {
          tool: 'draw_strokes',
          args: {
            canvasId,
            canvasLayerId: inkLayerId,
            strokes: [
              {
                points2d: [
                  [0.08, 0.68],
                  [0.24, 0.72],
                  [0.42, 0.69],
                ],
                color: '#e2e8f0',
                size: 0.022,
                smooth: true,
              },
              {
                points2d: [
                  [0.52, 0.58],
                  [0.72, 0.61],
                  [0.9, 0.57],
                ],
                color: '#fde68a',
                size: 0.018,
                smooth: true,
              },
              {
                points2d: [
                  [0.04, 0.24],
                  [0.22, 0.3],
                  [0.44, 0.22],
                  [0.68, 0.32],
                  [0.96, 0.25],
                ],
                color: '#94a3b8',
                size: 0.024,
                smooth: true,
              },
            ],
          },
        },
        {
          tool: 'set_environment_and_lights',
          args: {
            backgroundColor: '#171c26',
            showGrid: false,
            surfaceTexture: 'watercolor',
            bloomEnabled: true,
            bloomStrength: 0.3,
          },
        },
        {
          tool: 'set_camera',
          args: {
            preset: 'front',
            target: [0, 1.5, 0],
            distance: 7.4,
          },
        },
      ];
    },
  },

  'warm-studio-lighting': {
    label: 'Offline: Warm Studio Lighting',
    steps: () => {
      const suffix = makeRecipeSuffix();
      const warmKeyLightId = `light-offline-warm-key-${suffix}`;
      const coolRimLightId = `light-offline-cool-rim-${suffix}`;
      const softBounceLightId = `light-offline-soft-bounce-${suffix}`;
      return [
        {
          tool: 'set_environment_and_lights',
          args: {
            backgroundColor: '#231f1c',
            showGrid: true,
            gridOpacity: 0.16,
            lightAzimuth: 0.92,
            lightElevation: 0.72,
            shadowsEnabled: true,
            sunMode: 'sun',
            toonShading: false,
            bloomEnabled: true,
            bloomStrength: 0.35,
            paperGrainEnabled: true,
            paperGrainIntensity: 0.18,
            surfaceTexture: 'canvas-weave',
            lightAction: 'add',
            lightId: warmKeyLightId,
            lightName: 'Warm Key Spot',
            lightKind: 'spot',
            lightPosition: [3.4, 3.8, 3.0],
            lightTarget: [0, 0.9, 0],
            lightColor: '#ffd29d',
            lightIntensity: 4.5,
            lightDistance: 16,
          },
        },
        {
          tool: 'set_environment_and_lights',
          args: {
            lightAction: 'add',
            lightId: coolRimLightId,
            lightName: 'Cool Rim Light',
            lightKind: 'point',
            lightPosition: [-3.4, 2.5, -2.6],
            lightColor: '#8cb8ff',
            lightIntensity: 2.3,
            lightDistance: 14,
          },
        },
        {
          tool: 'set_environment_and_lights',
          args: {
            lightAction: 'add',
            lightId: softBounceLightId,
            lightName: 'Soft Bounce Fill',
            lightKind: 'point',
            lightPosition: [-1.4, 0.9, 3.1],
            lightColor: '#f7e6cf',
            lightIntensity: 1.4,
            lightDistance: 12,
          },
        },
        {
          tool: 'draw_shapes',
          args: {
            shapes: [
              {
                kind: 'circle',
                center: [0, 0.01, 0],
                normal: [0, 1, 0],
                radius: 2.2,
                segments: 48,
                color: '#d6bfa2',
                fillColor: '#3a332e',
                size: 0.025,
                createStroke: true,
                createFill: true,
              },
            ],
          },
        },
        {
          tool: 'set_camera',
          args: {
            target: [0, 0.9, 0],
            azimuth: 0.55,
            polar: 1.24,
            distance: 7.4,
          },
        },
      ];
    },
  },

  'sculpt-mascot-stage': {
    label: 'Offline: Sculpt Mascot Stage',
    steps: () => {
      const suffix = makeRecipeSuffix();
      const canvasId = `canvas-offline-mascot-bg-${suffix}`;
      const bgLayerId = `layer-offline-mascot-bg-${suffix}`;
      const pedestalGuideId = `guide-offline-mascot-pedestal-${suffix}`;
      const headGuideId = `guide-offline-mascot-head-${suffix}`;
      const keyLightId = `light-offline-mascot-key-${suffix}`;
      return [
        {
          tool: 'manage_canvases_and_layers',
          args: {
            action: 'create_canvas',
            canvasId,
            layerId: bgLayerId,
            name: 'Mascot Backdrop',
            position: [0, 1.6, -1.6],
            width: 5.4,
            height: 3.4,
          },
        },
        {
          tool: 'manage_3d_guides',
          args: {
            action: 'add_primitive',
            guideId: pedestalGuideId,
            name: 'Stage Pedestal',
            primitiveKind: 'cylinder',
            position: [0, 0.22, 0],
            scale: [1.55, 0.44, 1.55],
          },
        },
        {
          tool: 'manage_3d_guides',
          args: {
            action: 'add_primitive',
            guideId: headGuideId,
            name: 'Mascot Head Form',
            primitiveKind: 'sphere',
            position: [0, 1.48, 0],
            scale: [1.1, 1.0, 1.0],
          },
        },
        {
          tool: 'create_fill_regions',
          args: {
            fills: [
              {
                planeOrigin: [0, 0, 0],
                planeNormal: [0, 1, 0],
                planeTangent: [1, 0, 0],
                contour: [
                  [-2.6, -1.8],
                  [2.6, -1.8],
                  [2.6, 1.8],
                  [-2.6, 1.8],
                ],
                color: '#ebe4d8',
                opacity: 1,
                mode: 'shaded',
              },
            ],
          },
        },
        {
          tool: 'draw_shapes',
          args: {
            shapes: [
              {
                kind: 'circle',
                center: [0, 0.45, 0],
                normal: [0, 1, 0],
                radius: 0.92,
                segments: 36,
                color: '#334155',
                size: 0.03,
                createStroke: true,
                createFill: false,
              },
              {
                kind: 'star',
                center: [1.15, 2.25, 0.2],
                normal: [0, 0, 1],
                radius: 0.22,
                innerRadius: 0.09,
                sides: 5,
                color: '#f59e0b',
                fillColor: '#fde68a',
                size: 0.025,
                createStroke: true,
                createFill: true,
              },
            ],
          },
        },
        {
          tool: 'draw_strokes',
          args: {
            strokes: [
              {
                points: [
                  [-0.36, 1.56, 0.56],
                  [-0.24, 1.66, 0.56],
                  [-0.12, 1.56, 0.56],
                ],
                color: '#1e293b',
                size: 0.032,
                smooth: true,
              },
              {
                points: [
                  [0.12, 1.56, 0.56],
                  [0.24, 1.66, 0.56],
                  [0.36, 1.56, 0.56],
                ],
                color: '#1e293b',
                size: 0.032,
                smooth: true,
              },
              {
                points: [
                  [-0.18, 1.32, 0.55],
                  [0, 1.24, 0.58],
                  [0.18, 1.32, 0.55],
                ],
                color: '#1e293b',
                size: 0.028,
                smooth: true,
              },
            ],
          },
        },
        {
          tool: 'set_environment_and_lights',
          args: {
            backgroundColor: '#f7f4ee',
            showGrid: false,
            shadowsEnabled: true,
            toonShading: true,
            surfaceTexture: 'sketchbook',
            lightAction: 'add',
            lightId: keyLightId,
            lightName: 'Mascot Key',
            lightKind: 'point',
            lightPosition: [2.4, 3.6, 2.8],
            lightColor: '#fff0d6',
            lightIntensity: 3.5,
            lightDistance: 14,
          },
        },
        {
          tool: 'set_camera',
          args: {
            target: [0, 1.2, 0],
            azimuth: 0.35,
            polar: 1.32,
            distance: 6.2,
          },
        },
      ];
    },
  },
};

export const OFFLINE_ART_RECIPES: readonly OfflineArtRecipeSpec[] = Object.freeze([
  {
    id: 'isometric-room-3d',
    titleKey: 'ai.offline.recipe.isometricRoom.title',
    descriptionKey: 'ai.offline.recipe.isometricRoom.description',
    stepCount: RECIPE_BUILDERS['isometric-room-3d'].steps().length,
  },
  {
    id: 'layered-2d-poster',
    titleKey: 'ai.offline.recipe.layeredPoster.title',
    descriptionKey: 'ai.offline.recipe.layeredPoster.description',
    stepCount: RECIPE_BUILDERS['layered-2d-poster'].steps().length,
  },
  {
    id: 'warm-studio-lighting',
    titleKey: 'ai.offline.recipe.warmLighting.title',
    descriptionKey: 'ai.offline.recipe.warmLighting.description',
    stepCount: RECIPE_BUILDERS['warm-studio-lighting'].steps().length,
  },
  {
    id: 'sculpt-mascot-stage',
    titleKey: 'ai.offline.recipe.mascotStage.title',
    descriptionKey: 'ai.offline.recipe.mascotStage.description',
    stepCount: RECIPE_BUILDERS['sculpt-mascot-stage'].steps().length,
  },
]);

/**
 * Executes a built-in native Gurat recipe using run_studio_batch with zero network calls.
 */
export async function runOfflineArtRecipe(
  executor: GuratCommandExecutor,
  recipeId: OfflineArtRecipeId,
): Promise<ToolCallResult> {
  const builder = RECIPE_BUILDERS[recipeId];
  return executor.execute('run_studio_batch', {
    label: builder.label,
    steps: builder.steps(),
  });
}
