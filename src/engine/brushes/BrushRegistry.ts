import type { BrushPreset, CustomBrushDefinition } from '../core/types';
import { BRUSH_PRESETS, registerBrushLookup } from './BrushPresets';

function cloneBrush(brush: CustomBrushDefinition): CustomBrushDefinition {
  return { ...brush };
}

export class BrushRegistry {
  private readonly builtIns = new Map<string, BrushPreset>();
  private readonly builtInList: readonly BrushPreset[];
  private readonly fallbackBrush: BrushPreset;
  private readonly userBrushes = new Map<string, CustomBrushDefinition>();
  private readonly projectBrushes = new Map<string, CustomBrushDefinition>();
  private readonly listeners = new Set<() => void>();

  constructor(builtInPresets: readonly BrushPreset[] = BRUSH_PRESETS) {
    this.builtInList = builtInPresets;
    for (const preset of builtInPresets) {
      this.builtIns.set(preset.id, preset);
    }
    this.fallbackBrush = this.builtIns.get('technical-pen') ?? builtInPresets[0];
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

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const brushRegistry = new BrushRegistry(BRUSH_PRESETS);
registerBrushLookup((id) => brushRegistry.getBrush(id));
