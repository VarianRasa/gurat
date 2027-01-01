import { GuratEngine } from '../core/GuratEngine';
import { brushRegistry } from '../brushes/BrushRegistry';
import { serializeGuratProject, deserializeGuratProject } from '../../storage/GuratSerializer';
import type { ComicPanel } from './ComicDocument';
import {
  independentScene,
  makeVariation,
  resolveVariation,
  validPanelSource,
  type PanelSource,
} from './SceneVariation';
import type { GuratProject } from '../core/types';

function checked(json: string) {
  const parsed = deserializeGuratProject(json);
  if (!parsed.ok || parsed.project.comic) throw Error('Invalid source scene');
  return parsed.project;
}
export function panelScene(base: GuratProject, source?: PanelSource) {
  if (source && !validPanelSource(source)) throw Error('Missing source');
  if (source?.kind === 'independent') return checked(source.scene);
  const { comic: _, ...scene } = base;
  return checked(JSON.stringify(source ? resolveVariation(scene, source.variation) : scene));
}

// Only the panel renderer is hydrated. The main engine retains its camera,
// history, selections and collaboration listeners while the page is open.
export class PanelSession {
  readonly editor: GuratEngine;
  constructor(host: HTMLElement) {
    this.editor = new GuratEngine(host);
    this.editor.setPanelPreviewIdle(true);
  }
  load(scene: GuratProject, panel: ComicPanel) {
    if (panel.frame >= (scene.animation?.frameCount ?? 24)) throw Error('Missing frame');
    const brushes = brushRegistry.getProjectBrushes();
    try {
      this.editor.hydrateProject(scene);
      this.editor.setCurrentFrame(panel.frame);
      this.editor.followRemoteCamera(panel.camera, panel.projection);
      this.editor.setTool('draw');
    } finally {
      brushRegistry.setProjectBrushes(brushes);
    }
  }
  preview(panel: ComicPanel, freeze = false) {
    const image = this.editor.exportImage({
      format: 'png',
      scale: freeze ? 4 : 1,
      maxWidth: freeze ? 4096 : 1200,
      transparentBackground: false,
    });
    if (!image || image === 'data:,') throw Error('Panel render failed');
    return { ...panel, image, missing: false, frozen: freeze };
  }
  start(base: GuratProject, panel: ComicPanel, kind: PanelSource['kind']) {
    const scene = panelScene(base, panel.source);
    const independent = kind === 'independent';
    this.load(
      independent && panel.source?.kind !== 'independent' ? independentScene(scene) : scene,
      panel,
    );
    const original = this.editor.serializeProject();
    return () => {
      const edited = this.editor.serializeProject();
      const prior = panel.source?.kind === 'linked' ? panel.source.variation.id : undefined;
      const source: PanelSource = independent
        ? { kind: 'independent', scene: serializeGuratProject(edited) }
        : {
            kind: 'linked',
            variation: makeVariation(
              panelScene(base),
              resolveVariation(scene, makeVariation(original, edited)),
              prior,
            ),
          };
      if (!validPanelSource(source)) throw Error('The panel source cannot be saved at this size.');
      return this.preview({
        ...panel,
        source,
        camera: edited.camera,
        projection: this.editor.getSnapshot().cameraProjection,
      });
    };
  }
  dispose() {
    this.editor.dispose();
  }
}
