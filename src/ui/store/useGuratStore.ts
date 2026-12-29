import { create } from 'zustand';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
} from '../../engine/core/GuratEngine';
import type { ThemeMode } from '../../engine/core/types';

export type OpenPopover =
  | 'none'
  | 'brush'
  | 'color'
  | 'primitives'
  | 'saved-guides'
  | 'shapes'
  | 'lens'
  | 'new-canvas';

export type StageTab = 'groups' | 'environment';

export interface GuratStoreState {
  engine: GuratEngine | null;
  snapshot: EngineSnapshot;
  openPopover: OpenPopover;
  stageOpen: boolean;
  stageTab: StageTab;
  theme: ThemeMode;
  canvasesRailOpen: boolean;
  bookmarksOpen: boolean;
  layersCanvasId: string | null;
  attachEngine(engine: GuratEngine): () => void;
  setOpenPopover(p: OpenPopover): void;
  togglePopover(p: Exclude<OpenPopover, 'none'>): void;
  setStageOpen(open: boolean): void;
  setStageTab(tab: StageTab): void;
  setCanvasesRailOpen(open: boolean): void;
  toggleCanvasesRail(): void;
  setBookmarksOpen(open: boolean): void;
  toggleBookmarks(): void;
  setLayersCanvasId(id: string | null): void;
  toggleTheme(): void;
  setTheme(t: ThemeMode): void;
}

function applyThemeToDocument(theme: ThemeMode): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme;
  }
}

export const useGuratStore = create<GuratStoreState>((set, get) => ({
  engine: null,
  snapshot: createDefaultEngineSnapshot(),
  openPopover: 'none',
  stageOpen: false,
  stageTab: 'groups',
  theme: 'light',
  canvasesRailOpen: false,
  bookmarksOpen: false,
  layersCanvasId: null,

  attachEngine(engine) {
    applyThemeToDocument(get().theme);
    set({
      engine,
      snapshot: engine.getSnapshot(),
    });

    const unsubSnapshot = engine.events.on('snapshot', (snapshot) => {
      if (get().engine !== engine) return;
      const currentLayersId = get().layersCanvasId;
      const staleLayers =
        currentLayersId !== null &&
        !snapshot.canvases.some((canvas) => canvas.id === currentLayersId);
      set(staleLayers ? { snapshot, layersCanvasId: null } : { snapshot });
    });

    const unsubStrokeStart = engine.events.on('strokeStart', () => {
      if (get().engine !== engine) return;
      if (get().openPopover !== 'none' || get().layersCanvasId !== null) {
        set({ openPopover: 'none', layersCanvasId: null });
      }
    });

    return () => {
      unsubSnapshot();
      unsubStrokeStart();
      if (get().engine === engine) {
        set({ engine: null });
      }
    };
  },

  setOpenPopover(openPopover) {
    if (get().openPopover !== openPopover) {
      set({ openPopover });
    }
  },

  togglePopover(popover) {
    set((state) => ({
      openPopover: state.openPopover === popover ? 'none' : popover,
    }));
  },

  setStageOpen(stageOpen) {
    set({ stageOpen });
  },

  setStageTab(stageTab) {
    set({ stageTab });
  },

  setCanvasesRailOpen(canvasesRailOpen) {
    set((state) => ({
      canvasesRailOpen,
      ...(canvasesRailOpen
        ? {}
        : {
            layersCanvasId: null,
            ...(state.openPopover === 'new-canvas' ? { openPopover: 'none' as const } : {}),
          }),
    }));
  },

  toggleCanvasesRail() {
    const next = !get().canvasesRailOpen;
    get().setCanvasesRailOpen(next);
  },

  setBookmarksOpen(bookmarksOpen) {
    set({ bookmarksOpen });
  },

  toggleBookmarks() {
    set((state) => ({ bookmarksOpen: !state.bookmarksOpen }));
  },

  setLayersCanvasId(layersCanvasId) {
    set({ layersCanvasId });
  },

  toggleTheme() {
    const next: ThemeMode = get().theme === 'light' ? 'dark' : 'light';
    applyThemeToDocument(next);
    set({ theme: next });
  },

  setTheme(theme) {
    applyThemeToDocument(theme);
    set({ theme });
  },
}));
