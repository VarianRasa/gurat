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
  | 'shapes';

export type StageTab = 'groups' | 'environment';

export interface GuratStoreState {
  engine: GuratEngine | null;
  snapshot: EngineSnapshot;
  openPopover: OpenPopover;
  stageOpen: boolean;
  stageTab: StageTab;
  theme: ThemeMode;
  attachEngine(engine: GuratEngine): () => void;
  setOpenPopover(p: OpenPopover): void;
  togglePopover(p: Exclude<OpenPopover, 'none'>): void;
  setStageOpen(open: boolean): void;
  setStageTab(tab: StageTab): void;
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

  attachEngine(engine) {
    applyThemeToDocument(get().theme);
    set({
      engine,
      snapshot: engine.getSnapshot(),
    });

    const unsubSnapshot = engine.events.on('snapshot', (snapshot) => {
      if (get().engine === engine) {
        set({ snapshot });
      }
    });

    const unsubStrokeStart = engine.events.on('strokeStart', () => {
      if (get().engine === engine && get().openPopover !== 'none') {
        set({ openPopover: 'none' });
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
