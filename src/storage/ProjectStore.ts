import type { CustomBrushDefinition, GuratProject } from '../engine/core/types';
import { parseCustomBrushDefinition } from './BrushSerializer';
import {
  deserializeGuideTemplate,
  type GuideTemplate,
} from './GuideTemplateSerializer';
import {
  deserializeGuratProject,
  serializeGuratProject,
  type DeserializeResult,
} from './GuratSerializer';

export type AutoSaveSettledResult = { ok: true } | { ok: false; error: unknown };

export interface ProjectSummary {
  id: string;
  name: string;
  updatedAt: number;
  thumbnailDataUrl: string | null;
}

interface StoredProjectRecord {
  id: string;
  name: string;
  updatedAt: number;
  thumbnailDataUrl: string | null;
  serializedProject: string;
}

interface FileSystemWritableLike {
  write(data: string): Promise<void>;
  close(): Promise<void>;
  abort?: () => Promise<void>;
}

interface FileSystemFileHandleLike {
  name?: string;
  getFile(): Promise<{ text(): Promise<string> }>;
  createWritable(): Promise<FileSystemWritableLike>;
}

interface WindowWithFileSystemAccess extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<FileSystemFileHandleLike>;
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<FileSystemFileHandleLike[]>;
}

const DB_VERSION = 3;
const STORE_NAME = 'projects';
const CUSTOM_BRUSHES_STORE_NAME = 'custom-brushes';
const GUIDE_TEMPLATES_STORE_NAME = 'guide-templates';
const GURAT_FILE_TYPES = [
  {
    description: 'Gurat Project',
    accept: { 'application/json': ['.gurat', '.json'] },
  },
];
const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function isAbortError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name: unknown }).name === 'AbortError'
  );
}

function sanitizeFilename(name: string): string {
  const withoutExt = name.trim().replace(/\.gurat$/i, '');
  const cleaned = withoutExt
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  const base = cleaned.length > 0 ? cleaned : 'untitled-sketch';
  const safeBase = WINDOWS_RESERVED_NAMES.test(base) ? `gurat-${base}` : base;
  return `${safeBase}.gurat`;
}

function createProjectId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `gurat-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function writeToHandle(handle: FileSystemFileHandleLike, content: string): Promise<void> {
  const writable = await handle.createWritable();
  try {
    await writable.write(content);
    await writable.close();
  } catch (err) {
    if (typeof writable.abort === 'function') {
      await writable.abort().catch(() => {});
    }
    throw err;
  }
}

export class ProjectStore {
  private readonly dbName: string;
  private dbInstance: IDBDatabase | null = null;
  private dbPromise: Promise<IDBDatabase> | null = null;
  private connectionGeneration = 0;
  private readonly fileHandles = new Map<string, FileSystemFileHandleLike>();
  private autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingSave: {
    getProject: () => GuratProject;
    getThumb: () => string | null;
  } | null = null;
  private inFlightSave: Promise<void> | null = null;

  constructor(dbName = 'gurat-db') {
    this.dbName = dbName;
  }

  private getDb(): Promise<IDBDatabase> {
    if (this.dbInstance) return Promise.resolve(this.dbInstance);
    if (this.dbPromise) return this.dbPromise;

    if (typeof indexedDB === 'undefined') {
      return Promise.reject(new Error('IndexedDB is unavailable in this environment.'));
    }

    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(this.dbName, DB_VERSION);
    } catch (err) {
      return Promise.reject(err);
    }

    const openGeneration = this.connectionGeneration;
    const promise = new Promise<IDBDatabase>((resolve, reject) => {
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(CUSTOM_BRUSHES_STORE_NAME)) {
          db.createObjectStore(CUSTOM_BRUSHES_STORE_NAME, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(GUIDE_TEMPLATES_STORE_NAME)) {
          db.createObjectStore(GUIDE_TEMPLATES_STORE_NAME, { keyPath: 'id' });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        // If close() ran while open was pending, close immediately instead of caching.
        if (this.connectionGeneration !== openGeneration || this.dbPromise !== promise) {
          db.close();
          reject(new Error('Database connection closed before opening completed.'));
          return;
        }
        db.onversionchange = () => {
          db.close();
          if (this.dbInstance === db) {
            this.dbInstance = null;
            this.dbPromise = null;
          }
        };
        db.onclose = () => {
          if (this.dbInstance === db) {
            this.dbInstance = null;
            this.dbPromise = null;
          }
        };
        this.dbInstance = db;
        resolve(db);
      };

      request.onerror = () => {
        if (this.dbPromise === promise) {
          this.dbPromise = null;
        }
        reject(request.error ?? new Error('Failed to open IndexedDB.'));
      };

      request.onblocked = () => {
        if (this.dbPromise === promise) {
          this.dbPromise = null;
        }
        reject(new Error('IndexedDB open request was blocked by another connection.'));
      };
    });

    this.dbPromise = promise;
    return promise;
  }

  private resetConnectionOnError(db: IDBDatabase, err: unknown): void {
    if (
      typeof err === 'object' &&
      err !== null &&
      'name' in err &&
      (err as { name: unknown }).name === 'InvalidStateError'
    ) {
      try {
        db.close();
      } catch {
        // Ignore already-closed connection errors.
      }
      if (this.dbInstance === db) {
        this.dbInstance = null;
        this.dbPromise = null;
      }
    }
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const db = await this.getDb();
    return new Promise<ProjectSummary[]>((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(STORE_NAME, 'readonly');
      } catch (err) {
        this.resetConnectionOnError(db, err);
        reject(err);
        return;
      }
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const records = (req.result as StoredProjectRecord[]) ?? [];
        const summaries: ProjectSummary[] = records.map((rec) => ({
          id: rec.id,
          name: rec.name,
          updatedAt: rec.updatedAt,
          thumbnailDataUrl: rec.thumbnailDataUrl ?? null,
        }));
        summaries.sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(summaries);
      };
      req.onerror = () => reject(req.error ?? new Error('Failed to list projects.'));
    });
  }

  private async getRecord(id: string): Promise<StoredProjectRecord | undefined> {
    const db = await this.getDb();
    return new Promise<StoredProjectRecord | undefined>((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(STORE_NAME, 'readonly');
      } catch (err) {
        this.resetConnectionOnError(db, err);
        reject(err);
        return;
      }
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result as StoredProjectRecord | undefined);
      req.onerror = () => reject(req.error ?? new Error(`Failed to read project "${id}".`));
    });
  }

  async loadProject(id: string): Promise<GuratProject | null> {
    const record = await this.getRecord(id);
    if (!record || typeof record.serializedProject !== 'string') return null;
    const result = deserializeGuratProject(record.serializedProject);
    return result.ok ? result.project : null;
  }

  async saveProject(project: GuratProject, thumbnailDataUrl?: string | null): Promise<void> {
    const serializedProject = serializeGuratProject(project);
    const updatedAt = Number.isFinite(project.updatedAt)
      ? Math.round(project.updatedAt)
      : Date.now();
    const db = await this.getDb();

    return new Promise<void>((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(STORE_NAME, 'readwrite');
      } catch (err) {
        this.resetConnectionOnError(db, err);
        reject(err);
        return;
      }
      const store = tx.objectStore(STORE_NAME);
      const writeRecord = (resolvedThumb: string | null) => {
        const record: StoredProjectRecord = {
          id: project.id,
          name: project.name,
          updatedAt,
          thumbnailDataUrl: resolvedThumb,
          serializedProject,
        };
        store.put(record);
      };

      if (thumbnailDataUrl === undefined) {
        const existingReq = store.get(project.id);
        existingReq.onsuccess = () => {
          const existing = existingReq.result as StoredProjectRecord | undefined;
          writeRecord(existing?.thumbnailDataUrl ?? null);
        };
        existingReq.onerror = () => {
          reject(existingReq.error ?? new Error(`Failed to read existing project "${project.id}".`));
        };
      } else {
        writeRecord(thumbnailDataUrl);
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error(`Failed to save project "${project.id}".`));
      tx.onabort = () => reject(tx.error ?? new Error(`Saving project "${project.id}" aborted.`));
    });
  }

  async deleteProject(id: string): Promise<void> {
    this.fileHandles.delete(id);
    await this.awaitInFlight();
    const db = await this.getDb();
    return new Promise<void>((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(STORE_NAME, 'readwrite');
      } catch (err) {
        this.resetConnectionOnError(db, err);
        reject(err);
        return;
      }
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error(`Failed to delete project "${id}".`));
      tx.onabort = () => reject(tx.error ?? new Error(`Deleting project "${id}" aborted.`));
    });
  }

  async duplicateProject(id: string): Promise<GuratProject | null> {
    const record = await this.getRecord(id);
    if (!record || typeof record.serializedProject !== 'string') return null;
    const result = deserializeGuratProject(record.serializedProject);
    if (!result.ok) return null;

    const copy: GuratProject = {
      ...result.project,
      id: createProjectId(),
      name: `${result.project.name} (Copy)`,
      updatedAt: Math.max(Date.now(), result.project.updatedAt + 1),
    };
    await this.saveProject(copy, record.thumbnailDataUrl ?? null);
    return copy;
  }

  async listCustomBrushes(): Promise<CustomBrushDefinition[]> {
    const db = await this.getDb();
    return new Promise<CustomBrushDefinition[]>((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(CUSTOM_BRUSHES_STORE_NAME, 'readonly');
      } catch (err) {
        this.resetConnectionOnError(db, err);
        reject(err);
        return;
      }
      const req = tx.objectStore(CUSTOM_BRUSHES_STORE_NAME).getAll();
      req.onsuccess = () => {
        const rawList = Array.isArray(req.result) ? req.result : [];
        const brushes: CustomBrushDefinition[] = [];
        for (const item of rawList) {
          const parsed = parseCustomBrushDefinition(item);
          if (parsed.ok) {
            brushes.push(parsed.brush);
          }
        }
        brushes.sort((a, b) => {
          const timeDiff = (b.createdAt ?? 0) - (a.createdAt ?? 0);
          return timeDiff !== 0 ? timeDiff : a.name.localeCompare(b.name);
        });
        resolve(brushes);
      };
      req.onerror = () => reject(req.error ?? new Error('Failed to list custom brushes.'));
    });
  }

  async saveCustomBrush(brush: CustomBrushDefinition): Promise<void> {
    await this.saveCustomBrushes([brush]);
  }

  async saveCustomBrushes(brushes: CustomBrushDefinition[]): Promise<CustomBrushDefinition[]> {
    if (brushes.length === 0) return [];
    const validated: CustomBrushDefinition[] = [];
    for (const brush of brushes) {
      const parsed = parseCustomBrushDefinition(brush);
      if (!parsed.ok) {
        throw new Error(parsed.error);
      }
      validated.push(parsed.brush);
    }

    const db = await this.getDb();
    return new Promise<CustomBrushDefinition[]>((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(CUSTOM_BRUSHES_STORE_NAME, 'readwrite');
      } catch (err) {
        this.resetConnectionOnError(db, err);
        reject(err);
        return;
      }
      const store = tx.objectStore(CUSTOM_BRUSHES_STORE_NAME);
      for (const item of validated) {
        store.put(item);
      }
      tx.oncomplete = () => resolve(validated);
      tx.onerror = () =>
        reject(tx.error ?? new Error('Failed to save custom brushes.'));
      tx.onabort = () =>
        reject(tx.error ?? new Error('Saving custom brushes aborted.'));
    });
  }

  async deleteCustomBrush(id: string): Promise<void> {
    const db = await this.getDb();
    return new Promise<void>((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(CUSTOM_BRUSHES_STORE_NAME, 'readwrite');
      } catch (err) {
        this.resetConnectionOnError(db, err);
        reject(err);
        return;
      }
      tx.objectStore(CUSTOM_BRUSHES_STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error(`Failed to delete custom brush "${id}".`));
      tx.onabort = () => reject(tx.error ?? new Error(`Deleting custom brush "${id}" aborted.`));
    });
  }

  async listGuideTemplates(): Promise<GuideTemplate[]> {
    const db = await this.getDb();
    return new Promise<GuideTemplate[]>((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(GUIDE_TEMPLATES_STORE_NAME, 'readonly');
      } catch (err) {
        this.resetConnectionOnError(db, err);
        reject(err);
        return;
      }
      const req = tx.objectStore(GUIDE_TEMPLATES_STORE_NAME).getAll();
      req.onsuccess = () => {
        const rawList = Array.isArray(req.result) ? req.result : [];
        const templates: GuideTemplate[] = [];
        for (const item of rawList) {
          const parsed = deserializeGuideTemplate(item);
          if (parsed.ok) {
            templates.push(parsed.template);
          }
        }
        templates.sort((a, b) => {
          const diff = b.updatedAt - a.updatedAt;
          return diff !== 0 ? diff : a.name.localeCompare(b.name);
        });
        resolve(templates);
      };
      req.onerror = () => reject(req.error ?? new Error('Failed to list guide templates.'));
    });
  }

  async saveGuideTemplate(template: GuideTemplate): Promise<GuideTemplate> {
    const parsed = deserializeGuideTemplate(template);
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }
    const validated: GuideTemplate = {
      ...parsed.template,
      updatedAt: Date.now(),
    };
    const db = await this.getDb();
    return new Promise<GuideTemplate>((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(GUIDE_TEMPLATES_STORE_NAME, 'readwrite');
      } catch (err) {
        this.resetConnectionOnError(db, err);
        reject(err);
        return;
      }
      tx.objectStore(GUIDE_TEMPLATES_STORE_NAME).put(validated);
      tx.oncomplete = () => resolve(validated);
      tx.onerror = () =>
        reject(tx.error ?? new Error(`Failed to save guide template "${validated.name}".`));
      tx.onabort = () =>
        reject(tx.error ?? new Error(`Saving guide template "${validated.name}" aborted.`));
    });
  }

  async deleteGuideTemplate(id: string): Promise<void> {
    const db = await this.getDb();
    return new Promise<void>((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(GUIDE_TEMPLATES_STORE_NAME, 'readwrite');
      } catch (err) {
        this.resetConnectionOnError(db, err);
        reject(err);
        return;
      }
      tx.objectStore(GUIDE_TEMPLATES_STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error(`Failed to delete guide template "${id}".`));
      tx.onabort = () => reject(tx.error ?? new Error(`Deleting guide template "${id}" aborted.`));
    });
  }

  scheduleAutoSave(
    getProject: () => GuratProject,
    getThumb: () => string | null,
    delayMs = 1500,
    onSettled?: (result: AutoSaveSettledResult) => void,
  ): void {
    if (this.autoSaveTimer !== null) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
    this.pendingSave = { getProject, getThumb };
    this.autoSaveTimer = setTimeout(() => {
      this.autoSaveTimer = null;
      this.flushAutoSave().then(
        () => onSettled?.({ ok: true }),
        (error: unknown) => onSettled?.({ ok: false, error }),
      );
    }, Math.max(0, delayMs));
  }

  hasPendingAutoSave(): boolean {
    return this.pendingSave !== null || this.inFlightSave !== null;
  }

  awaitInFlight(): Promise<void> {
    return (this.inFlightSave ?? Promise.resolve()).catch(() => undefined);
  }

  flushAutoSave(): Promise<void> {
    if (this.autoSaveTimer !== null) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
    const pending = this.pendingSave;
    this.pendingSave = null;
    if (!pending) {
      return this.inFlightSave ?? Promise.resolve();
    }

    let project: GuratProject;
    let thumb: string | null;
    try {
      project = pending.getProject();
      thumb = pending.getThumb();
    } catch (err) {
      return Promise.reject(err);
    }
    const generation = this.connectionGeneration;
    const run = (this.inFlightSave ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => {
        if (this.connectionGeneration !== generation) {
          return;
        }
        return this.saveProject(project, thumb);
      });
    this.inFlightSave = run;
    const clearInFlight = () => {
      if (this.inFlightSave === run) {
        this.inFlightSave = null;
      }
    };
    run.then(clearInFlight, clearInFlight);
    return run;
  }

  cancelPendingAutoSave(): void {
    if (this.autoSaveTimer !== null) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
    this.pendingSave = null;
  }

  async saveProjectToDisk(project: GuratProject, saveAs = false): Promise<boolean> {
    const content = serializeGuratProject(project);
    const suggestedName = sanitizeFilename(project.name);
    const win = typeof window !== 'undefined' ? (window as WindowWithFileSystemAccess) : undefined;

    const existingHandle = !saveAs ? this.fileHandles.get(project.id) : undefined;
    if (existingHandle) {
      try {
        await writeToHandle(existingHandle, content);
        return true;
      } catch (err) {
        if (isAbortError(err)) return false;
        this.fileHandles.delete(project.id);
        throw err;
      }
    }

    if (typeof win?.showSaveFilePicker === 'function') {
      let handle: FileSystemFileHandleLike;
      try {
        handle = await win.showSaveFilePicker({
          suggestedName,
          types: GURAT_FILE_TYPES,
        });
      } catch (err) {
        if (isAbortError(err)) return false;
        throw err;
      }
      await writeToHandle(handle, content);
      this.fileHandles.set(project.id, handle);
      return true;
    }

    // Fallback: Blob download for browsers without File System Access API.
    const blob = new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = suggestedName;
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
    return true;
  }

  async openProjectFromDisk(): Promise<DeserializeResult | null> {
    const win = typeof window !== 'undefined' ? (window as WindowWithFileSystemAccess) : undefined;

    if (typeof win?.showOpenFilePicker === 'function') {
      let handles: FileSystemFileHandleLike[];
      try {
        handles = await win.showOpenFilePicker({
          multiple: false,
          types: GURAT_FILE_TYPES,
        });
      } catch (err) {
        if (isAbortError(err)) return null;
        throw err;
      }
      const handle = handles[0];
      if (!handle) return null;
      const file = await handle.getFile();
      const text = await file.text();
      const result = deserializeGuratProject(text);
      if (result.ok) {
        let shouldRemember = true;
        try {
          if (await this.getRecord(result.project.id)) {
            shouldRemember = false;
          }
        } catch {
          shouldRemember = !this.fileHandles.has(result.project.id);
        }
        if (shouldRemember) {
          this.fileHandles.set(result.project.id, handle);
        }
      }
      return result;
    }

    // Fallback: hidden <input type="file"> for browsers without File System Access API.
    return new Promise<DeserializeResult | null>((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.gurat,.json';
      input.style.display = 'none';

      let settled = false;
      const finish = (value: DeserializeResult | null) => {
        if (settled) return;
        settled = true;
        input.removeEventListener('change', onChange);
        input.removeEventListener('cancel', onCancel);
        input.remove();
        resolve(value);
      };

      const onChange = () => {
        const file = input.files?.[0];
        if (!file) {
          finish(null);
          return;
        }
        file
          .text()
          .then((text) => finish(deserializeGuratProject(text)))
          .catch((err) => {
            const detail = err instanceof Error ? err.message : 'Unable to read file.';
            finish({ ok: false, error: `Failed to read selected file: ${detail}` });
          });
      };

      const onCancel = () => {
        finish(null);
      };

      input.addEventListener('change', onChange);
      input.addEventListener('cancel', onCancel);
      document.body.appendChild(input);
      input.click();
    });
  }

  close(): void {
    this.connectionGeneration += 1;
    this.cancelPendingAutoSave();
    this.dbPromise = null;
    if (this.dbInstance) {
      const db = this.dbInstance;
      this.dbInstance = null;
      db.close();
    }
  }
}
