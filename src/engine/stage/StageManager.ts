import type { EnvironmentConfig, GroupData, GroupModifiers, SurfaceTextureId } from '../core/types';
import { normalizeModifierHexColor } from './ModifierMath';

export const DEFAULT_OUTLINE_COLOR = '#14161a';

export function createDefaultGroupModifiers(): GroupModifiers {
  return {
    boilEnabled: false,
    boilAmplitude: 0.025,
    boilSpeed: 10,
    buildOnEnabled: false,
    buildOnProgress: 1,
    outlineEnabled: false,
    outlineWidth: 1.32,
    outlineColor: DEFAULT_OUTLINE_COLOR,
  };
}

function clampModRange(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function normalizeGroupModifiers(
  raw?: Partial<GroupModifiers> | null,
  base?: GroupModifiers,
): GroupModifiers {
  const defaults = base ? { ...base } : createDefaultGroupModifiers();
  if (!raw) return defaults;
  return {
    boilEnabled: typeof raw.boilEnabled === 'boolean' ? raw.boilEnabled : defaults.boilEnabled,
    boilAmplitude:
      raw.boilAmplitude !== undefined
        ? clampModRange(raw.boilAmplitude, 0, 0.15, defaults.boilAmplitude)
        : defaults.boilAmplitude,
    boilSpeed:
      raw.boilSpeed !== undefined
        ? clampModRange(raw.boilSpeed, 4, 24, defaults.boilSpeed)
        : defaults.boilSpeed,
    buildOnEnabled:
      typeof raw.buildOnEnabled === 'boolean' ? raw.buildOnEnabled : defaults.buildOnEnabled,
    buildOnProgress:
      raw.buildOnProgress !== undefined
        ? clampModRange(raw.buildOnProgress, 0, 1, defaults.buildOnProgress)
        : defaults.buildOnProgress,
    outlineEnabled:
      typeof raw.outlineEnabled === 'boolean' ? raw.outlineEnabled : defaults.outlineEnabled,
    outlineWidth:
      raw.outlineWidth !== undefined
        ? clampModRange(raw.outlineWidth, 1.05, 2.0, defaults.outlineWidth)
        : defaults.outlineWidth,
    outlineColor:
      raw.outlineColor !== undefined
        ? normalizeModifierHexColor(raw.outlineColor, defaults.outlineColor)
        : defaults.outlineColor,
  };
}

function cloneGroup(group: GroupData): GroupData {
  return group.modifiers ? { ...group, modifiers: { ...group.modifiers } } : { ...group };
}

export interface SurfaceTexturePreset {
  id: SurfaceTextureId;
  name: string;
  description: string;
  defaultIntensity: number;
}

export const SURFACE_TEXTURES: readonly SurfaceTexturePreset[] = Object.freeze([
  Object.freeze({
    id: 'smooth',
    name: 'Clean Paper',
    description: 'Crisp ungrained digital surface',
    defaultIntensity: 0,
  }),
  Object.freeze({
    id: 'watercolor',
    name: 'Cold-Press Watercolor',
    description: 'Bumpy cotton paper tooth for expressive washes',
    defaultIntensity: 0.26,
  }),
  Object.freeze({
    id: 'sketchbook',
    name: 'Warm Sketchbook',
    description: 'Fine laid-paper fibers with soft graphite grain',
    defaultIntensity: 0.24,
  }),
  Object.freeze({
    id: 'canvas-weave',
    name: 'Linen Canvas',
    description: 'Woven orthogonal warp and weft thread texture',
    defaultIntensity: 0.28,
  }),
  Object.freeze({
    id: 'blueprint',
    name: 'Blueprint Grid',
    description: 'Technical drafting grid with minor and major lines',
    defaultIntensity: 0.32,
  }),
  Object.freeze({
    id: 'dot-grid',
    name: 'Dot Journal',
    description: 'Subtle spaced dot matrix for layouts and sketches',
    defaultIntensity: 0.28,
  }),
]);

const VALID_SURFACE_TEXTURE_IDS: ReadonlySet<string> = new Set<SurfaceTextureId>(
  SURFACE_TEXTURES.map((preset) => preset.id),
);

export function isValidSurfaceTextureId(value: unknown): value is SurfaceTextureId {
  return typeof value === 'string' && VALID_SURFACE_TEXTURE_IDS.has(value);
}

function getSurfaceTexturePreset(id: SurfaceTextureId): SurfaceTexturePreset {
  return SURFACE_TEXTURES.find((preset) => preset.id === id) ?? SURFACE_TEXTURES[0];
}

export interface EnvironmentPreset {
  id: string;
  name: string;
  backgroundColor: string;
  gridOpacity: number;
  lightAzimuth: number;
  lightElevation: number;
  shadowsEnabled: boolean;
}

export const ENVIRONMENT_PRESETS: readonly EnvironmentPreset[] = Object.freeze([
  Object.freeze({
    id: 'paper-white',
    name: 'Paper White',
    backgroundColor: '#f5f5f7',
    gridOpacity: 0.35,
    lightAzimuth: Math.PI / 4,
    lightElevation: Math.PI / 3,
    shadowsEnabled: true,
  }),
  Object.freeze({
    id: 'warm-sketch',
    name: 'Warm Sketch',
    backgroundColor: '#f4efe6',
    gridOpacity: 0.32,
    lightAzimuth: Math.PI / 5,
    lightElevation: (Math.PI * 5) / 14,
    shadowsEnabled: true,
  }),
  Object.freeze({
    id: 'soft-mist',
    name: 'Soft Mist',
    backgroundColor: '#e8edf2',
    gridOpacity: 0.3,
    lightAzimuth: Math.PI / 3,
    lightElevation: Math.PI / 3,
    shadowsEnabled: true,
  }),
  Object.freeze({
    id: 'studio-neutral',
    name: 'Studio Neutral',
    backgroundColor: '#d9dce1',
    gridOpacity: 0.38,
    lightAzimuth: Math.PI / 4,
    lightElevation: Math.PI / 3,
    shadowsEnabled: true,
  }),
  Object.freeze({
    id: 'dark-slate',
    name: 'Dark Slate',
    backgroundColor: '#1e2430',
    gridOpacity: 0.28,
    lightAzimuth: Math.PI / 4,
    lightElevation: Math.PI / 3,
    shadowsEnabled: true,
  }),
  Object.freeze({
    id: 'midnight',
    name: 'Midnight',
    backgroundColor: '#0f1117',
    gridOpacity: 0.22,
    lightAzimuth: (Math.PI * 2) / 5,
    lightElevation: Math.PI / 3,
    shadowsEnabled: true,
  }),
]);

const GROUP_COLORS: readonly string[] = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
  '#84cc16',
];

const DEFAULT_PRESET = ENVIRONMENT_PRESETS[0];

function clampOpacity(value: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(1, value));
}

function clampPixelateSize(value: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(2, Math.min(16, Math.round(value)));
}

function createDefaultEnvironment(): EnvironmentConfig {
  return {
    presetId: DEFAULT_PRESET.id,
    backgroundColor: DEFAULT_PRESET.backgroundColor,
    showGrid: true,
    gridOpacity: DEFAULT_PRESET.gridOpacity,
    lightAzimuth: DEFAULT_PRESET.lightAzimuth,
    lightElevation: DEFAULT_PRESET.lightElevation,
    shadowsEnabled: DEFAULT_PRESET.shadowsEnabled,
    sunMode: 'sun',
    toonShading: false,
    bloomEnabled: false,
    bloomStrength: 0.65,
    paperGrainEnabled: false,
    paperGrainIntensity: 0.18,
    surfaceTexture: 'smooth',
    contextFadeEnabled: false,
    dofEnabled: false,
    dofFocus: 10,
    dofAperture: 0.002,
    pixelateEnabled: false,
    pixelateSize: 4,
  };
}

function createDefaultGroup(): GroupData {
  return {
    id: 'group-1',
    name: 'Group 1',
    color: GROUP_COLORS[0],
    visible: true,
    locked: false,
    parentId: null,
    opacity: 1,
    isReference: false,
  };
}

export class StageManager {
  private groups: GroupData[];
  private activeGroupId: string;
  private soloGroupId: string | null = null;
  private environment: EnvironmentConfig;
  private nextGroupSeq = 2;

  constructor() {
    const initial = createDefaultGroup();
    this.groups = [initial];
    this.activeGroupId = initial.id;
    this.environment = createDefaultEnvironment();
  }

  getGroups(): GroupData[] {
    return this.groups.map(cloneGroup);
  }

  getGroup(id: string): GroupData | undefined {
    const found = this.groups.find((group) => group.id === id);
    return found ? cloneGroup(found) : undefined;
  }

  getActiveGroupId(): string {
    return this.activeGroupId;
  }

  setActiveGroup(id: string): void {
    if (this.groups.some((group) => group.id === id)) {
      this.activeGroupId = id;
    }
  }

  createGroup(name?: string, color?: string): GroupData {
    const seq = this.allocateGroupSeq();
    const id = `group-${seq}`;
    const trimmedName = name?.trim();
    const trimmedColor = color?.trim();
    const group: GroupData = {
      id,
      name: trimmedName && trimmedName.length > 0 ? trimmedName : `Group ${seq}`,
      color:
        trimmedColor && trimmedColor.length > 0
          ? trimmedColor
          : GROUP_COLORS[(seq - 1) % GROUP_COLORS.length],
      visible: true,
      locked: false,
      parentId: null,
      opacity: 1,
      isReference: false,
    };
    this.groups.push(group);
    this.activeGroupId = group.id;
    return { ...group };
  }

  renameGroup(id: string, name: string): void {
    const group = this.groups.find((item) => item.id === id);
    const trimmed = name.trim();
    if (group && trimmed.length > 0) {
      group.name = trimmed;
    }
  }

  setGroupColor(id: string, color: string): void {
    const group = this.groups.find((item) => item.id === id);
    const trimmed = color.trim();
    if (group && trimmed.length > 0) {
      group.color = trimmed;
    }
  }

  setGroupVisibility(id: string, visible: boolean): void {
    const group = this.groups.find((item) => item.id === id);
    if (group) {
      group.visible = visible;
    }
  }

  setGroupLocked(id: string, locked: boolean): void {
    const group = this.groups.find((item) => item.id === id);
    if (group) {
      group.locked = locked;
    }
  }

  setGroupOpacity(id: string, opacity: number): void {
    const group = this.groups.find((item) => item.id === id);
    if (group && Number.isFinite(opacity)) {
      group.opacity = clampOpacity(opacity, group.opacity);
    }
  }

  toggleGroupReference(id: string): void {
    const group = this.groups.find((item) => item.id === id);
    if (group) {
      // Non-destructive override: preserve underlying opacity and locked state.
      group.isReference = !group.isReference;
    }
  }

  setGroupModifiers(id: string, patch: Partial<GroupModifiers>): boolean {
    const group = this.groups.find((item) => item.id === id);
    if (!group) {
      return false;
    }
    group.modifiers = normalizeGroupModifiers(patch, group.modifiers);
    return true;
  }

  getSoloGroupId(): string | null {
    return this.soloGroupId;
  }

  toggleSoloGroup(id: string): void {
    if (!this.groups.some((group) => group.id === id)) {
      return;
    }
    this.soloGroupId = this.soloGroupId === id ? null : id;
  }

  reorderGroup(id: string, targetIndex: number): void {
    if (!Number.isFinite(targetIndex)) {
      return;
    }
    const currentIndex = this.groups.findIndex((group) => group.id === id);
    if (currentIndex === -1) {
      return;
    }
    const clampedIndex = Math.max(0, Math.min(this.groups.length - 1, Math.trunc(targetIndex)));
    if (clampedIndex === currentIndex) {
      return;
    }
    const [moved] = this.groups.splice(currentIndex, 1);
    this.groups.splice(clampedIndex, 0, moved);
  }

  duplicateGroup(id: string): GroupData | null {
    const index = this.groups.findIndex((group) => group.id === id);
    if (index === -1) {
      return null;
    }
    const source = this.groups[index];
    const seq = this.allocateGroupSeq();
    const copy: GroupData = {
      ...cloneGroup(source),
      id: `group-${seq}`,
      name: `${source.name} Copy`,
    };
    this.groups.splice(index + 1, 0, copy);
    this.activeGroupId = copy.id;
    return cloneGroup(copy);
  }

  deleteGroup(id: string): boolean {
    if (this.groups.length <= 1) {
      return false;
    }
    const index = this.groups.findIndex((group) => group.id === id);
    if (index === -1) {
      return false;
    }
    this.groups.splice(index, 1);
    if (this.soloGroupId === id) {
      this.soloGroupId = null;
    }
    if (this.activeGroupId === id) {
      const nextIndex = Math.max(0, index - 1);
      this.activeGroupId = this.groups[nextIndex].id;
    }
    return true;
  }

  mergeGroupDown(id: string, reassignStrokes: (fromId: string, toId: string) => void): boolean {
    const index = this.groups.findIndex((group) => group.id === id);
    if (index <= 0) {
      return false;
    }
    const target = this.groups[index - 1];
    reassignStrokes(id, target.id);
    this.groups.splice(index, 1);
    if (this.soloGroupId === id) {
      this.soloGroupId = null;
    }
    if (this.activeGroupId === id) {
      this.activeGroupId = target.id;
    }
    return true;
  }

  isGroupEditable(id: string): boolean {
    const group = this.groups.find((item) => item.id === id);
    if (!group || group.locked || group.isReference) {
      return false;
    }
    return this.isGroupVisible(id);
  }

  isGroupVisible(id: string): boolean {
    const group = this.groups.find((item) => item.id === id);
    if (!group) {
      return false;
    }
    if (this.soloGroupId !== null) {
      return group.id === this.soloGroupId;
    }
    return group.visible;
  }

  getEnvironment(): EnvironmentConfig {
    return { ...this.environment };
  }

  updateEnvironment(patch: Partial<EnvironmentConfig>): void {
    if (patch.presetId !== undefined) {
      this.environment.presetId = patch.presetId;
    }
    if (patch.backgroundColor !== undefined) {
      this.environment.backgroundColor = patch.backgroundColor;
    }
    if (patch.showGrid !== undefined) {
      this.environment.showGrid = patch.showGrid;
    }
    if (patch.gridOpacity !== undefined && Number.isFinite(patch.gridOpacity)) {
      this.environment.gridOpacity = clampOpacity(patch.gridOpacity, this.environment.gridOpacity);
    }
    if (patch.lightAzimuth !== undefined && Number.isFinite(patch.lightAzimuth)) {
      this.environment.lightAzimuth = patch.lightAzimuth;
    }
    if (patch.lightElevation !== undefined && Number.isFinite(patch.lightElevation)) {
      this.environment.lightElevation = patch.lightElevation;
    }
    if (patch.shadowsEnabled !== undefined) {
      this.environment.shadowsEnabled = patch.shadowsEnabled;
    }
    if (patch.sunMode === 'sun' || patch.sunMode === 'moon') {
      this.environment.sunMode = patch.sunMode;
    }
    if (patch.toonShading !== undefined) {
      this.environment.toonShading = patch.toonShading;
    }
    if (patch.bloomEnabled !== undefined) {
      this.environment.bloomEnabled = patch.bloomEnabled;
    }
    if (patch.bloomStrength !== undefined && Number.isFinite(patch.bloomStrength)) {
      this.environment.bloomStrength = Math.max(0, patch.bloomStrength);
    }
    if (patch.paperGrainEnabled !== undefined) {
      this.environment.paperGrainEnabled = patch.paperGrainEnabled;
      if (patch.paperGrainEnabled === false && patch.surfaceTexture === undefined) {
        this.environment.surfaceTexture = 'smooth';
      }
    }
    if (patch.paperGrainIntensity !== undefined && Number.isFinite(patch.paperGrainIntensity)) {
      this.environment.paperGrainIntensity = clampOpacity(
        patch.paperGrainIntensity,
        this.environment.paperGrainIntensity,
      );
    }
    if (isValidSurfaceTextureId(patch.surfaceTexture)) {
      const preset = getSurfaceTexturePreset(patch.surfaceTexture);
      this.environment.surfaceTexture = patch.surfaceTexture;
      if (patch.paperGrainEnabled === undefined) {
        if (patch.surfaceTexture === 'smooth') {
          this.environment.paperGrainEnabled = false;
        } else {
          this.environment.paperGrainEnabled = true;
          if (
            patch.paperGrainIntensity === undefined &&
            this.environment.paperGrainIntensity <= 0.01
          ) {
            this.environment.paperGrainIntensity = preset.defaultIntensity;
          }
        }
      }
    }
    if (patch.contextFadeEnabled !== undefined) {
      this.environment.contextFadeEnabled = patch.contextFadeEnabled;
    }
    if (patch.dofEnabled !== undefined) {
      this.environment.dofEnabled = patch.dofEnabled;
    }
    if (patch.dofFocus !== undefined && Number.isFinite(patch.dofFocus) && patch.dofFocus > 0) {
      this.environment.dofFocus = patch.dofFocus;
    }
    if (
      patch.dofAperture !== undefined &&
      Number.isFinite(patch.dofAperture) &&
      patch.dofAperture >= 0
    ) {
      this.environment.dofAperture = patch.dofAperture;
    }
    if (patch.pixelateEnabled !== undefined) {
      this.environment.pixelateEnabled = patch.pixelateEnabled;
    }
    if (patch.pixelateSize !== undefined && Number.isFinite(patch.pixelateSize)) {
      this.environment.pixelateSize = clampPixelateSize(
        patch.pixelateSize,
        this.environment.pixelateSize,
      );
    }
  }

  applyPreset(presetId: string): void {
    const preset = ENVIRONMENT_PRESETS.find((item) => item.id === presetId);
    if (!preset) {
      return;
    }
    this.environment = {
      ...this.environment,
      presetId: preset.id,
      backgroundColor: preset.backgroundColor,
      gridOpacity: preset.gridOpacity,
      lightAzimuth: preset.lightAzimuth,
      lightElevation: preset.lightElevation,
      shadowsEnabled: preset.shadowsEnabled,
    };
  }

  serialize(): { groups: GroupData[]; activeGroupId: string; environment: EnvironmentConfig } {
    return {
      groups: this.getGroups(),
      activeGroupId: this.activeGroupId,
      environment: this.getEnvironment(),
    };
  }

  hydrate(data: { groups: GroupData[]; activeGroupId: string; environment: EnvironmentConfig }): void {
    if (data.groups.length === 0) {
      const fallback = createDefaultGroup();
      this.groups = [fallback];
      this.activeGroupId = fallback.id;
    } else {
      this.groups = data.groups.map((group) => {
        const next: GroupData = {
          ...group,
          parentId: group.parentId ?? null,
          opacity: clampOpacity(group.opacity, 1),
          isReference: Boolean(group.isReference),
        };
        if (group.modifiers !== undefined) {
          next.modifiers = normalizeGroupModifiers(group.modifiers);
        }
        return next;
      });
      const hasActive = this.groups.some((group) => group.id === data.activeGroupId);
      this.activeGroupId = hasActive ? data.activeGroupId : this.groups[0].id;
    }

    this.soloGroupId = null;

    const defaults = createDefaultEnvironment();
    const paperGrainEnabled =
      typeof data.environment.paperGrainEnabled === 'boolean'
        ? data.environment.paperGrainEnabled
        : defaults.paperGrainEnabled;
    const surfaceTexture: SurfaceTextureId = isValidSurfaceTextureId(
      data.environment.surfaceTexture,
    )
      ? data.environment.surfaceTexture
      : paperGrainEnabled
        ? 'sketchbook'
        : 'smooth';
    this.environment = {
      presetId: data.environment.presetId,
      backgroundColor: data.environment.backgroundColor,
      showGrid: data.environment.showGrid,
      gridOpacity: clampOpacity(data.environment.gridOpacity, defaults.gridOpacity),
      lightAzimuth: Number.isFinite(data.environment.lightAzimuth)
        ? data.environment.lightAzimuth
        : defaults.lightAzimuth,
      lightElevation: Number.isFinite(data.environment.lightElevation)
        ? data.environment.lightElevation
        : defaults.lightElevation,
      shadowsEnabled: data.environment.shadowsEnabled,
      sunMode:
        data.environment.sunMode === 'sun' || data.environment.sunMode === 'moon'
          ? data.environment.sunMode
          : defaults.sunMode,
      toonShading:
        typeof data.environment.toonShading === 'boolean'
          ? data.environment.toonShading
          : defaults.toonShading,
      bloomEnabled:
        typeof data.environment.bloomEnabled === 'boolean'
          ? data.environment.bloomEnabled
          : defaults.bloomEnabled,
      bloomStrength:
        Number.isFinite(data.environment.bloomStrength) && data.environment.bloomStrength >= 0
          ? data.environment.bloomStrength
          : defaults.bloomStrength,
      paperGrainEnabled,
      paperGrainIntensity: Number.isFinite(data.environment.paperGrainIntensity)
        ? clampOpacity(data.environment.paperGrainIntensity, defaults.paperGrainIntensity)
        : defaults.paperGrainIntensity,
      surfaceTexture,
      contextFadeEnabled:
        typeof data.environment.contextFadeEnabled === 'boolean'
          ? data.environment.contextFadeEnabled
          : defaults.contextFadeEnabled,
      dofEnabled:
        typeof data.environment.dofEnabled === 'boolean'
          ? data.environment.dofEnabled
          : defaults.dofEnabled,
      dofFocus:
        Number.isFinite(data.environment.dofFocus) && data.environment.dofFocus > 0
          ? data.environment.dofFocus
          : defaults.dofFocus,
      dofAperture:
        Number.isFinite(data.environment.dofAperture) && data.environment.dofAperture >= 0
          ? data.environment.dofAperture
          : defaults.dofAperture,
      pixelateEnabled:
        typeof data.environment.pixelateEnabled === 'boolean'
          ? data.environment.pixelateEnabled
          : defaults.pixelateEnabled,
      pixelateSize: clampPixelateSize(data.environment.pixelateSize, defaults.pixelateSize),
    };

    let maxSeq = 1;
    for (const group of this.groups) {
      const match = /^group-(\d+)$/.exec(group.id);
      if (match) {
        const parsed = Number.parseInt(match[1], 10);
        if (parsed > maxSeq) {
          maxSeq = parsed;
        }
      }
    }
    this.nextGroupSeq = maxSeq + 1;
  }

  private allocateGroupSeq(): number {
    while (this.groups.some((group) => group.id === `group-${this.nextGroupSeq}`)) {
      this.nextGroupSeq++;
    }
    const seq = this.nextGroupSeq;
    this.nextGroupSeq++;
    return seq;
  }
}
