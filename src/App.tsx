import { useCallback, useEffect, useRef, useState } from 'react';
import type { GuratEngine } from './engine/core/GuratEngine';
import { createDefaultProject } from './engine/core/types';
import { ProjectStore, type ProjectSummary } from './storage/ProjectStore';
import { useGuratStore } from './ui/store/useGuratStore';
import { ViewportCanvas } from './ui/components/ViewportCanvas';
import { TopBar } from './ui/components/TopBar';
import { BrushSidebar } from './ui/components/BrushSidebar';
import { BrushLibraryPopover } from './ui/components/BrushLibraryPopover';
import { ColorMaterialPopover } from './ui/components/ColorMaterialPopover';
import { CanvasesRail } from './ui/components/CanvasesRail';
import { BottomContextDock } from './ui/components/BottomContextDock';
import { BookmarksBar } from './ui/components/BookmarksBar';
import { StageDrawer } from './ui/components/StageDrawer';
import { CameraCubeWidget } from './ui/components/CameraCubeWidget';
import { ProjectGalleryModal } from './ui/components/ProjectGalleryModal';
import { ExportModal } from './ui/components/ExportModal';

const AUTOSAVE_DEBOUNCE_MS = 1500;
const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function createProjectId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `gurat-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function sanitizeDownloadName(name: string, ext: string): string {
  const cleaned = name
    .trim()
    .replace(/\.(gurat|png|jpg|jpeg|glb)$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  const base = cleaned.length > 0 ? cleaned : 'untitled-sketch';
  const safeBase = WINDOWS_RESERVED_NAMES.test(base) ? `gurat-${base}` : base;
  return `${safeBase}.${ext}`;
}

function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Invalid image data URL.');
  }
  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mimeMatch = /^data:([^;,]+)/i.exec(header);
  const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';

  if (/;base64$/i.test(header)) {
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }
  return new Blob([decodeURIComponent(body)], { type: mime });
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => {
      try {
        if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
      } catch {
        // Ignore teardown errors when environment has already unloaded.
      }
    }, 1000);
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return target.closest('[contenteditable="true"], [contenteditable=""]') !== null;
}

export default function App() {
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const setOpenPopover = useGuratStore((s) => s.setOpenPopover);
  const setLayersCanvasId = useGuratStore((s) => s.setLayersCanvasId);

  const [galleryOpen, setGalleryOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [saveStatus, setSaveStatus] = useState<string>('Saved');
  const [importError, setImportError] = useState<string | null>(null);

  const projectStoreRef = useRef<ProjectStore | null>(null);
  const hydratedRef = useRef(false);
  const saveGenRef = useRef(0);
  const storageAvailableRef = useRef(true);

  const refreshProjects = useCallback(async (store?: ProjectStore | null) => {
    const activeStore = store ?? projectStoreRef.current;
    if (!activeStore || !storageAvailableRef.current) return [];
    try {
      const list = await activeStore.listProjects();
      setProjects(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  const scheduleEngineAutoSave = useCallback(
    (store: ProjectStore, activeEngine: GuratEngine, isCancelled?: () => boolean) => {
      const gen = ++saveGenRef.current;
      setSaveStatus('Unsaved…');
      store.scheduleAutoSave(
        () => activeEngine.serializeProject(),
        () => activeEngine.captureThumbnail(),
        AUTOSAVE_DEBOUNCE_MS,
        (result) => {
          if (isCancelled?.() || saveGenRef.current !== gen) return;
          if (result.ok) {
            setSaveStatus('Saved');
            void refreshProjects(store);
          } else {
            setSaveStatus('Save failed');
          }
        },
      );
    },
    [refreshProjects],
  );

  const flushAutoSaveNow = useCallback(async (store?: ProjectStore | null): Promise<boolean> => {
    const activeStore = store ?? projectStoreRef.current;
    if (!activeStore || !storageAvailableRef.current) return true;
    const gen = saveGenRef.current;
    try {
      await activeStore.flushAutoSave();
      if (saveGenRef.current === gen) {
        setSaveStatus('Saved');
      }
      return true;
    } catch {
      if (saveGenRef.current === gen) {
        setSaveStatus('Save failed');
      }
      return false;
    }
  }, []);

  // Restore latest local project, attach debounced auto-save, and flush on hide/pagehide.
  useEffect(() => {
    if (!engine) return;

    let cancelled = false;
    hydratedRef.current = false;
    storageAvailableRef.current = true;

    const store = new ProjectStore();
    projectStoreRef.current = store;

    const initialize = async () => {
      try {
        const summaries = await store.listProjects();
        if (cancelled) return;

        let loaded = null;
        for (const summary of summaries) {
          const candidate = await store.loadProject(summary.id);
          if (cancelled) return;
          if (candidate) {
            loaded = candidate;
            break;
          }
        }

        if (loaded) {
          engine.hydrateProject(loaded);
          setProjects(summaries);
        } else {
          const fresh = createDefaultProject(createProjectId(), 'Untitled Sketch');
          engine.hydrateProject(fresh);
          await store.saveProject(fresh, engine.captureThumbnail());
          if (cancelled) return;
          setProjects(await store.listProjects());
        }
        if (!cancelled) {
          hydratedRef.current = true;
          setSaveStatus('Saved');
        }
      } catch {
        if (cancelled) return;
        storageAvailableRef.current = false;
        const fresh = createDefaultProject(createProjectId(), 'Untitled Sketch');
        engine.hydrateProject(fresh);
        hydratedRef.current = true;
        setSaveStatus('Local storage unavailable');
      }
    };

    void initialize();

    const unsubMutated = engine.events.on('mutated', () => {
      if (cancelled || !hydratedRef.current || !storageAvailableRef.current) return;
      scheduleEngineAutoSave(store, engine, () => cancelled);
    });

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushAutoSaveNow(store);
      }
    };

    const onPageHide = () => {
      void flushAutoSaveNow(store);
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      cancelled = true;
      hydratedRef.current = false;
      const hadPending = store.hasPendingAutoSave();
      unsubMutated();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);

      if (hadPending) {
        void store
          .flushAutoSave()
          .finally(() => {
            store.close();
            if (projectStoreRef.current === store) {
              projectStoreRef.current = null;
            }
          })
          .catch(() => {});
      } else {
        store.close();
        if (projectStoreRef.current === store) {
          projectStoreRef.current = null;
        }
      }
    };
  }, [engine, flushAutoSaveNow, scheduleEngineAutoSave]);

  const handleOpenGallery = useCallback(async () => {
    setImportError(null);
    setGalleryOpen(true);
    await flushAutoSaveNow();
    await refreshProjects();
  }, [flushAutoSaveNow, refreshProjects]);

  const handleNewSketch = useCallback(async () => {
    if (!engine) return;
    const store = projectStoreRef.current;
    const flushed = await flushAutoSaveNow(store);
    if (!flushed) {
      setImportError('Could not save your current sketch before creating a new one.');
      return;
    }

    const fresh = createDefaultProject(createProjectId(), 'Untitled Sketch');
    engine.hydrateProject(fresh);
    if (store && storageAvailableRef.current) {
      try {
        await store.saveProject(fresh, engine.captureThumbnail());
        await refreshProjects(store);
        setSaveStatus('Saved');
      } catch {
        setSaveStatus('Save failed');
      }
    }
    setImportError(null);
    setGalleryOpen(false);
  }, [engine, flushAutoSaveNow, refreshProjects]);

  const handleOpenProject = useCallback(
    async (id: string) => {
      if (!engine) return;
      if (id === engine.getSnapshot().projectId) {
        setImportError(null);
        setGalleryOpen(false);
        return;
      }
      const store = projectStoreRef.current;
      if (!store || !storageAvailableRef.current) return;

      const flushed = await flushAutoSaveNow(store);
      if (!flushed) {
        setImportError('Could not save your current sketch before switching projects.');
        return;
      }
      try {
        const loaded = await store.loadProject(id);
        if (!loaded) {
          setImportError('Could not open this project because its saved data is corrupted or missing.');
          return;
        }
        engine.hydrateProject(loaded);
        await refreshProjects(store);
        setSaveStatus('Saved');
        setImportError(null);
        setGalleryOpen(false);
      } catch (err) {
        setImportError(err instanceof Error ? err.message : 'Failed to open project.');
      }
    },
    [engine, flushAutoSaveNow, refreshProjects],
  );

  const handleRenameProject = useCallback(
    async (id: string, rawName: string) => {
      if (!engine) return;
      const name = rawName.trim();
      if (!name) return;
      const store = projectStoreRef.current;

      if (id === engine.getSnapshot().projectId) {
        await store?.awaitInFlight();
        const hadPending = store?.hasPendingAutoSave() ?? false;
        const gen = ++saveGenRef.current;
        store?.cancelPendingAutoSave();
        engine.setProjectMeta(id, name);
        if (store && storageAvailableRef.current) {
          try {
            await store.saveProject(engine.serializeProject(), engine.captureThumbnail());
            if (saveGenRef.current === gen) {
              setSaveStatus('Saved');
            }
            await refreshProjects(store);
          } catch {
            if (hadPending) {
              scheduleEngineAutoSave(store, engine);
            }
            setSaveStatus('Save failed');
          }
        }
        return;
      }

      if (!store || !storageAvailableRef.current) return;
      try {
        const existing = await store.loadProject(id);
        if (!existing) {
          setImportError('Could not rename project because its saved data could not be loaded.');
          return;
        }
        await store.saveProject({ ...existing, name, updatedAt: Date.now() });
        await refreshProjects(store);
      } catch (err) {
        setImportError(err instanceof Error ? err.message : 'Failed to rename project.');
      }
    },
    [engine, refreshProjects, scheduleEngineAutoSave],
  );

  const handleDuplicateProject = useCallback(
    async (id: string) => {
      if (!engine) return;
      const store = projectStoreRef.current;
      if (!store || !storageAvailableRef.current) return;

      if (id === engine.getSnapshot().projectId) {
        const flushed = await flushAutoSaveNow(store);
        if (!flushed) {
          setImportError('Could not save your current sketch before duplicating it.');
          return;
        }
      }
      try {
        const copy = await store.duplicateProject(id);
        if (!copy) {
          setImportError('Could not duplicate project because its saved data could not be loaded.');
          return;
        }
        await refreshProjects(store);
      } catch (err) {
        setImportError(err instanceof Error ? err.message : 'Failed to duplicate project.');
      }
    },
    [engine, flushAutoSaveNow, refreshProjects],
  );

  const handleDeleteProject = useCallback(
    async (id: string) => {
      if (!engine) return;
      const store = projectStoreRef.current;
      if (!store || !storageAvailableRef.current) return;

      const deletingActive = id === engine.getSnapshot().projectId;
      let hadPending = false;
      if (deletingActive) {
        await store.awaitInFlight();
        hadPending = store.hasPendingAutoSave();
        store.cancelPendingAutoSave();
      }
      try {
        await store.deleteProject(id);
      } catch (err) {
        if (deletingActive && hadPending) {
          scheduleEngineAutoSave(store, engine);
        }
        setImportError(err instanceof Error ? err.message : 'Failed to delete project.');
        return;
      }

      if (deletingActive) {
        saveGenRef.current += 1;
      }
      try {
        const remaining = await store.listProjects();
        if (deletingActive) {
          let fallback = null;
          for (const summary of remaining) {
            const candidate = await store.loadProject(summary.id);
            if (candidate) {
              fallback = candidate;
              break;
            }
          }
          if (fallback) {
            engine.hydrateProject(fallback);
          } else {
            const fresh = createDefaultProject(createProjectId(), 'Untitled Sketch');
            engine.hydrateProject(fresh);
            await store.saveProject(fresh, engine.captureThumbnail());
          }
          setSaveStatus('Saved');
        }
        await refreshProjects(store);
      } catch (err) {
        setImportError(err instanceof Error ? err.message : 'Failed to refresh projects after deletion.');
      }
    },
    [engine, refreshProjects, scheduleEngineAutoSave],
  );

  const handleImportFile = useCallback(async () => {
    if (!engine) return;
    const store = projectStoreRef.current;
    if (!store) return;

    setImportError(null);
    try {
      const result = await store.openProjectFromDisk();
      if (result === null) return;
      if (!result.ok) {
        setImportError(result.error);
        return;
      }

      const flushed = await flushAutoSaveNow(store);
      if (!flushed) {
        setImportError('Could not save your current sketch before importing.');
        return;
      }

      let imported = { ...result.project, updatedAt: Date.now() };
      if (storageAvailableRef.current) {
        try {
          const existingProjects = await store.listProjects();
          const existingIds = new Set(existingProjects.map((project) => project.id));
          if (existingIds.has(imported.id)) {
            let freshId = createProjectId();
            while (existingIds.has(freshId)) {
              freshId = createProjectId();
            }
            imported = { ...imported, id: freshId };
          }
        } catch {
          // Proceed to saveProject so real storage failures surface through the error banner below.
        }
        try {
          await store.saveProject(imported, null);
        } catch (err) {
          setSaveStatus('Save failed');
          setImportError(
            err instanceof Error
              ? `Failed to save imported project: ${err.message}`
              : 'Failed to save imported project.',
          );
          return;
        }
      }

      engine.hydrateProject(imported);
      if (storageAvailableRef.current) {
        try {
          const thumb = engine.captureThumbnail();
          if (thumb) {
            await store.saveProject(imported, thumb);
          }
          await refreshProjects(store);
          setSaveStatus('Saved');
        } catch {
          setSaveStatus('Save failed');
        }
      }
      setImportError(null);
      setGalleryOpen(false);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import .gurat file.');
    }
  }, [engine, flushAutoSaveNow, refreshProjects]);

  const handleQuickSave = useCallback(async () => {
    if (!engine) return;
    const store = projectStoreRef.current;
    await flushAutoSaveNow(store);
    if (!store) return;
    try {
      const saved = await store.saveProjectToDisk(engine.serializeProject(), false);
      if (saved) {
        setSaveStatus('Saved to disk');
      }
    } catch {
      setSaveStatus('Save failed');
    }
  }, [engine, flushAutoSaveNow]);

  const handleExportImage = useCallback(
    (opts: { format: 'png' | 'jpeg'; scale: 1 | 2 | 4; transparentBackground: boolean }) => {
      if (!engine) return;
      try {
        const dataUrl = engine.exportImage(opts);
        const blob = dataUrlToBlob(dataUrl);
        const ext = opts.format === 'jpeg' ? 'jpg' : 'png';
        const name = sanitizeDownloadName(engine.getSnapshot().projectName, ext);
        triggerBlobDownload(blob, name);
        setExportOpen(false);
      } catch {
        setSaveStatus('Export failed');
      }
    },
    [engine],
  );

  const handleExportGLB = useCallback(async () => {
    if (!engine) return;
    try {
      const buffer = await engine.exportGLB();
      const blob = new Blob([buffer], { type: 'model/gltf-binary' });
      const name = sanitizeDownloadName(engine.getSnapshot().projectName, 'glb');
      triggerBlobDownload(blob, name);
      setExportOpen(false);
    } catch {
      setSaveStatus('Export failed');
    }
  }, [engine]);

  const handleSaveGurat = useCallback(async () => {
    if (!engine) return;
    const store = projectStoreRef.current;
    await flushAutoSaveNow(store);
    if (!store) return;
    try {
      const saved = await store.saveProjectToDisk(engine.serializeProject(), true);
      if (saved) {
        setSaveStatus('Saved to disk');
        setExportOpen(false);
      }
    } catch {
      setSaveStatus('Save failed');
    }
  }, [engine, flushAutoSaveNow]);

  // Global keyboard shortcuts
  useEffect(() => {
    if (!engine) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (exportOpen) {
          setExportOpen(false);
          return;
        }
        if (galleryOpen) {
          setGalleryOpen(false);
          return;
        }
        setOpenPopover('none');
        setLayersCanvasId(null);
        if (engine.getSnapshot().isDrawingGuide) {
          engine.startDrawGuideMode(false);
        }
        engine.clearSelection();
        return;
      }

      if (exportOpen || galleryOpen) return;
      if (isEditableTarget(e.target)) return;

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const snap = engine.getSnapshot();

      if (mod) {
        if (key === 'z' && !e.altKey) {
          e.preventDefault();
          if (e.shiftKey) {
            engine.redo();
          } else {
            engine.undo();
          }
          return;
        }
        if (key === 'y' && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          engine.redo();
          return;
        }
        if (key === 's' && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          void handleQuickSave();
          return;
        }
        if (key === 'c' && !e.shiftKey && !e.altKey) {
          if (snap.selectedStrokeIds.length > 0) {
            e.preventDefault();
            engine.copySelected();
          }
          return;
        }
        if (key === 'v' && !e.shiftKey && !e.altKey) {
          if (e.repeat) return;
          if (snap.clipboardCount > 0) {
            e.preventDefault();
            engine.pasteClipboard();
          }
          return;
        }
        if (key === 'd' && !e.shiftKey && !e.altKey) {
          if (e.repeat) return;
          e.preventDefault();
          engine.duplicateSelected();
          return;
        }
        return;
      }

      if (e.altKey) return;

      if (key === 'b') {
        engine.setTool('draw');
      } else if (key === 'e') {
        if (e.repeat) return;
        engine.setTool(snap.activeTool === 'erase' ? 'vacuum' : 'erase');
      } else if (key === 'v') {
        engine.setTool('vacuum');
      } else if (key === 's') {
        engine.setTool('select');
      } else if (key === 'f') {
        engine.setTool('fill');
      } else if (key === 'c') {
        if (e.repeat) return;
        engine.setContextFade(!snap.contextFadeEnabled);
      } else if (key === 'g') {
        if (e.repeat) return;
        engine.startDrawGuideMode(!snap.isDrawingGuide);
      } else if (key === 'm') {
        if (e.repeat) return;
        engine.setMirror({ enabled: !snap.mirror.enabled });
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (
          snap.selectedStrokeIds.length > 0 ||
          snap.selectedFillIds.length > 0 ||
          snap.selectedGuideId !== null ||
          snap.selectedCanvasId !== null
        ) {
          e.preventDefault();
          engine.deleteSelected();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [engine, exportOpen, galleryOpen, handleQuickSave, setLayersCanvasId, setOpenPopover]);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[var(--studio-canvas)] text-[var(--studio-fg)]">
      <ViewportCanvas />

      <TopBar
        onOpenGallery={() => {
          void handleOpenGallery();
        }}
        onOpenExport={() => setExportOpen(true)}
        onQuickSave={() => {
          void handleQuickSave();
        }}
        saveStatus={saveStatus}
      />

      <BrushSidebar />
      <BrushLibraryPopover />
      <ColorMaterialPopover />
      <CanvasesRail />
      <BottomContextDock />
      <BookmarksBar />
      <StageDrawer />
      <CameraCubeWidget />

      <ProjectGalleryModal
        open={galleryOpen}
        projects={projects}
        activeProjectId={snapshot.projectId}
        importError={importError}
        onClose={() => setGalleryOpen(false)}
        onNewSketch={() => {
          void handleNewSketch();
        }}
        onOpenProject={(id) => {
          void handleOpenProject(id);
        }}
        onRenameProject={(id, name) => {
          void handleRenameProject(id, name);
        }}
        onDuplicateProject={(id) => {
          void handleDuplicateProject(id);
        }}
        onDeleteProject={(id) => {
          void handleDeleteProject(id);
        }}
        onImportFile={() => {
          void handleImportFile();
        }}
      />

      <ExportModal
        open={exportOpen}
        projectName={snapshot.projectName}
        onClose={() => setExportOpen(false)}
        onExportImage={handleExportImage}
        onExportGLB={() => {
          void handleExportGLB();
        }}
        onSaveGurat={() => {
          void handleSaveGurat();
        }}
      />
    </main>
  );
}
