import type {
  BrushCategory,
  BrushGeometryKind,
  BrushPackId,
  BrushPackMeta,
  BrushPreset,
  CustomBrushDefinition,
} from '../core/types';
import { BRUSH_PACKS, BRUSH_PRESETS, registerBrushLookup } from './BrushPresets';

export const BRUSH_PREFS_STORAGE_KEY = 'gurat-brush-prefs-v1';
const MAX_RECENT_BRUSHES = 24;

export interface BrushSearchOptions {
  query?: string;
  packId?: BrushPackId;
  category?: BrushCategory;
  builder?: BrushGeometryKind;
  onlyFavorites?: boolean;
  onlyRecent?: boolean;
  onlyCustom?: boolean;
}

interface PersistedBrushPrefs {
  favorites: string[];
  recentIds: string[];
}

function cloneBrush(brush: CustomBrushDefinition): CustomBrushDefinition {
  return { ...brush };
}

function safeReadPrefs(storageKey: string | null): PersistedBrushPrefs {
  if (!storageKey) return { favorites: [], recentIds: [] };
  try {
    if (typeof localStorage === 'undefined') return { favorites: [], recentIds: [] };
    const raw = localStorage.getItem(storageKey);
    if (!raw) return { favorites: [], recentIds: [] };
    const parsed = JSON.parse(raw) as Partial<PersistedBrushPrefs>;
    const favorites = Array.isArray(parsed.favorites)
      ? parsed.favorites.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
    const recentIds = Array.isArray(parsed.recentIds)
      ? parsed.recentIds
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
          .slice(0, MAX_RECENT_BRUSHES)
      : [];
    return { favorites, recentIds };
  } catch {
    return { favorites: [], recentIds: [] };
  }
}

function safeWritePrefs(storageKey: string | null, prefs: PersistedBrushPrefs): void {
  if (!storageKey) return;
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(storageKey, JSON.stringify(prefs));
  } catch {
    // Ignore quota / privacy mode storage failures.
  }
}

export class BrushRegistry {
  private readonly builtIns = new Map<string, BrushPreset>();
  private readonly builtInByPack = new Map<BrushPackId, BrushPreset[]>();
  private readonly builtInList: readonly BrushPreset[];
  private readonly fallbackBrush: BrushPreset;
  private readonly userBrushes = new Map<string, CustomBrushDefinition>();
  private readonly projectBrushes = new Map<string, CustomBrushDefinition>();
  private readonly listeners = new Set<() => void>();
  private readonly prefsStorageKey: string | null;
  private readonly favorites: Set<string>;
  private recentIds: string[];

  constructor(
    builtInPresets: readonly BrushPreset[] = BRUSH_PRESETS,
    prefsStorageKey: string | null = BRUSH_PREFS_STORAGE_KEY,
  ) {
    this.builtInList = builtInPresets;
    this.prefsStorageKey = prefsStorageKey;
    for (const preset of builtInPresets) {
      this.builtIns.set(preset.id, preset);
      if (preset.packId) {
        const list = this.builtInByPack.get(preset.packId);
        if (list) list.push(preset);
        else this.builtInByPack.set(preset.packId, [preset]);
      }
    }
    this.fallbackBrush = this.builtIns.get('technical-pen') ?? builtInPresets[0];

    const prefs = safeReadPrefs(prefsStorageKey);
    this.favorites = new Set<string>(prefs.favorites);
    this.recentIds = prefs.recentIds;
  }

  getPacks(): readonly BrushPackMeta[] {
    return BRUSH_PACKS;
  }

  getBrushesByPack(packId: BrushPackId): BrushPreset[] {
    const base = this.builtInByPack.get(packId) ?? [];
    const userMatches = Array.from(this.userBrushes.values()).filter((b) => b.packId === packId);
    return userMatches.length > 0 ? [...base, ...userMatches.map(cloneBrush)] : [...base];
  }

  isFavorite(id: string): boolean {
    return this.favorites.has(id);
  }

  getFavorites(): string[] {
    return Array.from(this.favorites);
  }

  toggleFavorite(id: string): boolean {
    if (!id) return false;
    let next: boolean;
    if (this.favorites.has(id)) {
      this.favorites.delete(id);
      next = false;
    } else {
      this.favorites.add(id);
      next = true;
    }
    this.persistPrefs();
    this.emit();
    return next;
  }

  getRecentIds(): string[] {
    return [...this.recentIds];
  }

  recordRecent(id: string): void {
    if (!id) return;
    if (!this.builtIns.has(id) && !this.userBrushes.has(id) && !this.projectBrushes.has(id)) {
      return;
    }
    if (this.recentIds[0] === id) return;
    this.recentIds = [id, ...this.recentIds.filter((entry) => entry !== id)].slice(
      0,
      MAX_RECENT_BRUSHES,
    );
    this.persistPrefs();
    this.emit();
  }

  searchBrushes(options: BrushSearchOptions = {}): BrushPreset[] {
    const rawQuery = options.query?.trim().toLowerCase() ?? '';
    const tokens = rawQuery.length > 0 ? rawQuery.split(/\s+/) : [];

    let pool: BrushPreset[];
    if (options.onlyRecent) {
      pool = [];
      for (const id of this.recentIds) {
        if (this.builtIns.has(id)) {
          pool.push(this.builtIns.get(id)!);
        } else if (this.userBrushes.has(id)) {
          pool.push(cloneBrush(this.userBrushes.get(id)!));
        } else if (this.projectBrushes.has(id)) {
          pool.push(cloneBrush(this.projectBrushes.get(id)!));
        }
      }
    } else if (options.onlyCustom) {
      pool = this.getUserBrushes();
    } else if (options.packId) {
      pool = this.getBrushesByPack(options.packId);
    } else {
      pool = this.getAllBrushes();
    }

    const filtered = pool.filter((brush) => {
      if (options.onlyCustom && brush.isBuiltIn !== false) return false;
      if (options.onlyFavorites && !this.favorites.has(brush.id)) return false;
      if (options.packId && brush.packId !== options.packId) return false;
      if (options.category && brush.category !== options.category) return false;
      if (options.builder && brush.builder !== options.builder) return false;
      if (tokens.length === 0) return true;

      const haystack = [
        brush.name,
        brush.id,
        brush.description ?? '',
        brush.packId ?? '',
        brush.category,
        brush.builder,
        brush.grainTextureId,
        ...(brush.tags ?? []),
      ]
        .join(' ')
        .toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });

    if (tokens.length === 0) {
      return filtered;
    }

    // Rank direct name matches ahead of description/tag matches so custom & exact hits never hide on page 2.
    const scored = filtered.map((brush, index) => {
      const lowerName = brush.name.toLowerCase();
      let score = 0;
      if (lowerName === rawQuery) score += 100;
      else if (lowerName.includes(rawQuery)) score += 60;
      if (tokens.every((tok) => lowerName.includes(tok))) score += 30;
      else if (tokens.some((tok) => lowerName.includes(tok))) score += 10;
      if (brush.isBuiltIn === false) score += 5;
      return { brush, score, index };
    });
    scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index));
    return scored.map((entry) => entry.brush);
  }

  hasBuiltIn(id: string): boolean {
    return this.builtIns.has(id);
  }

  isCustomBrush(id: string): boolean {
    return !this.builtIns.has(id) && (this.userBrushes.has(id) || this.projectBrushes.has(id));
  }

  getBuiltInBrushes(): readonly BrushPreset[] {
    return this.builtInList;
  }

  getBrush(id: string): BrushPreset {
    const builtIn = this.builtIns.get(id);
    if (builtIn) return builtIn;

    const userBrush = this.userBrushes.get(id);
    if (userBrush) return userBrush;

    const projectBrush = this.projectBrushes.get(id);
    if (projectBrush) return projectBrush;

    return this.fallbackBrush;
  }

  getUserBrushes(): CustomBrushDefinition[] {
    return Array.from(this.userBrushes.values(), cloneBrush);
  }

  getProjectBrushes(): CustomBrushDefinition[] {
    return Array.from(this.projectBrushes.values(), cloneBrush);
  }

  getAllBrushes(): BrushPreset[] {
    return [...this.builtInList, ...this.getUserBrushes()];
  }

  setUserBrushes(brushes: CustomBrushDefinition[]): void {
    this.userBrushes.clear();
    for (const brush of brushes) {
      if (!brush || !brush.id || this.builtIns.has(brush.id)) continue;
      this.userBrushes.set(brush.id, { ...cloneBrush(brush), isBuiltIn: false });
    }
    this.emit();
  }

  upsertUserBrush(brush: CustomBrushDefinition): void {
    if (!brush || !brush.id || this.builtIns.has(brush.id)) return;
    this.userBrushes.set(brush.id, { ...cloneBrush(brush), isBuiltIn: false });
    this.emit();
  }

  removeUserBrush(id: string): boolean {
    const deleted = this.userBrushes.delete(id);
    if (deleted) {
      this.emit();
    }
    return deleted;
  }

  setProjectBrushes(brushes: CustomBrushDefinition[]): void {
    this.projectBrushes.clear();
    for (const brush of brushes) {
      if (!brush || !brush.id || this.builtIns.has(brush.id)) continue;
      this.projectBrushes.set(brush.id, { ...cloneBrush(brush), isBuiltIn: false });
    }
    this.emit();
  }

  clearProjectBrushes(): void {
    if (this.projectBrushes.size === 0) return;
    this.projectBrushes.clear();
    this.emit();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private persistPrefs(): void {
    safeWritePrefs(this.prefsStorageKey, {
      favorites: Array.from(this.favorites),
      recentIds: this.recentIds,
    });
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const brushRegistry = new BrushRegistry(BRUSH_PRESETS);
registerBrushLookup((id) => brushRegistry.getBrush(id));
