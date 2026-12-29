import { useId, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BoxSelect,
  Copy,
  Eye,
  EyeOff,
  Laptop,
  Lock,
  Merge,
  Moon,
  Mouse,
  Plus,
  Sun,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { ENVIRONMENT_PRESETS } from '../../engine/stage/StageManager';
import { useGuratStore } from '../store/useGuratStore';

export function StageDrawer() {
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const stageOpen = useGuratStore((s) => s.stageOpen);
  const stageTab = useGuratStore((s) => s.stageTab);
  const theme = useGuratStore((s) => s.theme);
  const setStageOpen = useGuratStore((s) => s.setStageOpen);
  const setStageTab = useGuratStore((s) => s.setStageTab);
  const setTheme = useGuratStore((s) => s.setTheme);

  const idPrefix = useId();
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

  if (!stageOpen) return null;

  const { groups, activeGroupId, soloGroupId, environment, navigationMode } = snapshot;

  const startRename = (id: string, currentName: string) => {
    setEditingGroupId(id);
    setDraftName(currentName);
  };

  const commitRename = (id: string) => {
    const trimmed = draftName.trim();
    if (trimmed.length > 0) {
      engine?.renameGroup(id, trimmed);
    }
    setEditingGroupId(null);
  };

  const azimuthDeg = Math.round(((environment.lightAzimuth * 180) / Math.PI + 360) % 360);
  const elevationDeg = Math.round((environment.lightElevation * 180) / Math.PI);

  return (
    <aside
      aria-label="Stage panel"
      className="studio-popover fixed bottom-20 right-3 top-[68px] z-20 flex w-[min(340px,calc(100vw-24px))] flex-col overflow-hidden rounded-[22px] sm:bottom-[124px] sm:right-4"
    >
      {/* Header with Groups & Environment tabs ONLY (no Resource tab in Phase 1) */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--studio-divider)] px-2.5 py-2">
        <div
          role="tablist"
          aria-label="Stage sections"
          className="grid flex-1 grid-cols-2 gap-1 rounded-xl bg-[var(--studio-surface-subtle)] p-1"
        >
          <button
            type="button"
            role="tab"
            id={`${idPrefix}-tab-groups`}
            aria-selected={stageTab === 'groups'}
            aria-controls={`${idPrefix}-panel-groups`}
            onClick={() => setStageTab('groups')}
            className={`min-h-10 rounded-lg px-2 text-[12px] font-medium tracking-tight transition-colors ${
              stageTab === 'groups'
                ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-xs'
                : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
            }`}
          >
            Groups
          </button>
          <button
            type="button"
            role="tab"
            id={`${idPrefix}-tab-environment`}
            aria-selected={stageTab === 'environment'}
            aria-controls={`${idPrefix}-panel-environment`}
            onClick={() => setStageTab('environment')}
            className={`min-h-10 rounded-lg px-2 text-[12px] font-medium tracking-tight transition-colors ${
              stageTab === 'environment'
                ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-xs'
                : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
            }`}
          >
            Environment
          </button>
        </div>

        <button
          type="button"
          onClick={() => setStageOpen(false)}
          aria-label="Close Stage"
          className="studio-btn shrink-0"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* Groups tab */}
      {stageTab === 'groups' ? (
        <div
          role="tabpanel"
          id={`${idPrefix}-panel-groups`}
          aria-labelledby={`${idPrefix}-tab-groups`}
          className="studio-scrollbar flex flex-1 flex-col gap-2 overflow-y-auto p-3"
        >
          <div className="flex items-center justify-between px-1">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
              {groups.length} {groups.length === 1 ? 'Group' : 'Groups'}
            </span>
            <button
              type="button"
              onClick={() => engine?.createGroup()}
              aria-label="Create group"
              className="studio-chip gap-1 px-2.5"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2} />
              <span>New</span>
            </button>
          </div>

          <div className="flex flex-col gap-1.5">
            {groups.map((group, index) => {
              const isActive = group.id === activeGroupId;
              const isSolo = soloGroupId === group.id;
              const isEditing = editingGroupId === group.id;

              return (
                <div
                  key={group.id}
                  className={`flex flex-col rounded-2xl border p-1.5 transition-colors ${
                    isActive
                      ? 'border-[var(--studio-active-bg)] bg-[var(--studio-surface-subtle)]'
                      : 'border-[var(--studio-border)] bg-transparent hover:bg-[var(--studio-hover)]'
                  }`}
                >
                  <div className="flex items-center gap-1">
                    {/* Color dot */}
                    <label
                      title={`Color for ${group.name}`}
                      className="relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-[var(--studio-hover)]"
                    >
                      <span
                        className="h-3.5 w-3.5 rounded-full border border-black/15"
                        style={{ backgroundColor: group.color }}
                      />
                      <input
                        type="color"
                        aria-label={`Color for ${group.name}`}
                        value={group.color}
                        onChange={(e) => engine?.setGroupColor(group.id, e.target.value)}
                        className="sr-only"
                      />
                    </label>

                    {/* Name / inline rename */}
                    {isEditing ? (
                      <input
                        type="text"
                        aria-label={`Rename ${group.name}`}
                        autoFocus
                        value={draftName}
                        onChange={(e) => setDraftName(e.target.value)}
                        onBlur={() => commitRename(group.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            commitRename(group.id);
                          } else if (e.key === 'Escape') {
                            setEditingGroupId(null);
                          }
                        }}
                        className="h-10 min-w-0 flex-1 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2 text-[12px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--studio-ring)]"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => engine?.setActiveGroup(group.id)}
                        onDoubleClick={() => startRename(group.id, group.name)}
                        title="Click to activate · Double-click to rename"
                        className={`flex min-h-10 min-w-0 flex-1 items-center truncate px-1 text-left text-[12.5px] font-medium tracking-tight ${
                          !group.visible ? 'opacity-45' : ''
                        }`}
                      >
                        <span className="truncate">{group.name}</span>
                      </button>
                    )}

                    {/* Quick controls */}
                    <button
                      type="button"
                      onClick={() => engine?.setGroupVisibility(group.id, !group.visible)}
                      aria-label={`${group.visible ? 'Hide' : 'Show'} ${group.name}`}
                      title={group.visible ? 'Hide group' : 'Show group'}
                      className="studio-btn h-10 w-10"
                    >
                      {group.visible ? (
                        <Eye className="h-3.5 w-3.5" strokeWidth={1.7} />
                      ) : (
                        <EyeOff className="h-3.5 w-3.5 opacity-45" strokeWidth={1.7} />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => engine?.setGroupLocked(group.id, !group.locked)}
                      aria-label={`${group.locked ? 'Unlock' : 'Lock'} ${group.name}`}
                      title={group.locked ? 'Unlock group' : 'Lock group'}
                      className={`studio-btn h-10 w-10 ${
                        group.locked ? 'text-[var(--studio-accent)]' : ''
                      }`}
                    >
                      {group.locked ? (
                        <Lock className="h-3.5 w-3.5" strokeWidth={1.8} />
                      ) : (
                        <Unlock className="h-3.5 w-3.5 opacity-60" strokeWidth={1.7} />
                      )}
                    </button>
                  </div>

                  {/* Secondary group actions strip on active group */}
                  {isActive ? (
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-0.5 border-t border-[var(--studio-divider)] pt-1">
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => engine?.selectGroupStrokes(group.id)}
                          aria-label={`Select all in ${group.name}`}
                          title="Select all strokes in group"
                          className="studio-btn h-10 w-10"
                        >
                          <BoxSelect className="h-3.5 w-3.5" strokeWidth={1.7} />
                        </button>
                        <button
                          type="button"
                          onClick={() => engine?.toggleSoloGroup(group.id)}
                          aria-label={`Solo ${group.name}`}
                          aria-pressed={isSolo}
                          title="Solo group"
                          className={`studio-btn h-10 w-10 text-[10.5px] font-bold ${
                            isSolo ? 'studio-btn-active' : 'text-[var(--studio-fg-muted)]'
                          }`}
                        >
                          S
                        </button>
                        <button
                          type="button"
                          disabled={index === 0}
                          onClick={() => engine?.reorderGroup(group.id, index - 1)}
                          aria-label={`Move ${group.name} up`}
                          title="Move up"
                          className="studio-btn h-10 w-10"
                        >
                          <ArrowUp className="h-3.5 w-3.5" strokeWidth={1.7} />
                        </button>
                        <button
                          type="button"
                          disabled={index === groups.length - 1}
                          onClick={() => engine?.reorderGroup(group.id, index + 1)}
                          aria-label={`Move ${group.name} down`}
                          title="Move down"
                          className="studio-btn h-10 w-10"
                        >
                          <ArrowDown className="h-3.5 w-3.5" strokeWidth={1.7} />
                        </button>
                        <button
                          type="button"
                          onClick={() => engine?.duplicateGroup(group.id)}
                          aria-label={`Duplicate ${group.name}`}
                          title="Duplicate group"
                          className="studio-btn h-10 w-10"
                        >
                          <Copy className="h-3.5 w-3.5" strokeWidth={1.7} />
                        </button>
                        <button
                          type="button"
                          disabled={index === 0}
                          onClick={() => engine?.mergeGroupDown(group.id)}
                          aria-label={`Merge ${group.name} down`}
                          title="Merge down"
                          className="studio-btn h-10 w-10"
                        >
                          <Merge className="h-3.5 w-3.5" strokeWidth={1.7} />
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={groups.length <= 1}
                        onClick={() => engine?.deleteGroup(group.id)}
                        aria-label={`Delete ${group.name}`}
                        title="Delete group"
                        className="studio-btn studio-btn-danger h-10 w-10"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* Environment tab */
        <div
          role="tabpanel"
          id={`${idPrefix}-panel-environment`}
          aria-labelledby={`${idPrefix}-tab-environment`}
          className="studio-scrollbar flex flex-1 flex-col gap-4 overflow-y-auto p-3.5"
        >
          {/* UI Studio Theme */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
              Studio Theme
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setTheme('light')}
                aria-pressed={theme === 'light'}
                className={`studio-chip gap-1.5 ${theme === 'light' ? 'studio-chip-active' : ''}`}
              >
                <Sun className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Light Studio</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                aria-pressed={theme === 'dark'}
                className={`studio-chip gap-1.5 ${theme === 'dark' ? 'studio-chip-active' : ''}`}
              >
                <Moon className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Dark Studio</span>
              </button>
            </div>
          </div>

          {/* Navigation Mode */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
              Navigation
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => engine?.setNavigationMode('mouse')}
                aria-pressed={navigationMode === 'mouse'}
                className={`studio-chip gap-1.5 ${
                  navigationMode === 'mouse' ? 'studio-chip-active' : ''
                }`}
              >
                <Mouse className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Mouse</span>
              </button>
              <button
                type="button"
                onClick={() => engine?.setNavigationMode('trackpad')}
                aria-pressed={navigationMode === 'trackpad'}
                className={`studio-chip gap-1.5 ${
                  navigationMode === 'trackpad' ? 'studio-chip-active' : ''
                }`}
              >
                <Laptop className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Trackpad</span>
              </button>
            </div>
          </div>

          <div className="studio-divider-x" aria-hidden="true" />

          {/* Environment Presets */}
          <div className="flex flex-col gap-2">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
              Backdrop
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {ENVIRONMENT_PRESETS.map((preset) => {
                const active = environment.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => engine?.applyEnvironmentPreset(preset.id)}
                    aria-pressed={active}
                    className={`flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-xl border p-1.5 transition-all ${
                      active
                        ? 'border-[var(--studio-active-bg)] ring-1 ring-[var(--studio-active-bg)]'
                        : 'border-[var(--studio-border)] hover:bg-[var(--studio-hover)]'
                    }`}
                  >
                    <span
                      className="h-6 w-full rounded-lg border border-black/10"
                      style={{ backgroundColor: preset.backgroundColor }}
                    />
                    <span className="w-full truncate text-center text-[10px] font-medium text-[var(--studio-fg-muted)]">
                      {preset.name}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Custom background color */}
            <div className="flex items-center justify-between gap-2 pt-1">
              <label
                htmlFor={`${idPrefix}-bg-color`}
                className="text-[12px] font-medium"
              >
                Custom Color
              </label>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] uppercase text-[var(--studio-fg-muted)]">
                  {environment.backgroundColor}
                </span>
                <input
                  id={`${idPrefix}-bg-color`}
                  type="color"
                  aria-label="Custom background color"
                  value={environment.backgroundColor}
                  onChange={(e) =>
                    engine?.updateEnvironment({
                      backgroundColor: e.target.value,
                      presetId: 'custom',
                    })
                  }
                  className="h-10 w-10 cursor-pointer rounded-lg border border-[var(--studio-border)] bg-transparent p-0.5"
                />
              </div>
            </div>
          </div>

          <div className="studio-divider-x" aria-hidden="true" />

          {/* Grid */}
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium">Ground Grid</span>
              <button
                type="button"
                onClick={() =>
                  engine?.updateEnvironment({ showGrid: !environment.showGrid })
                }
                aria-label="Toggle Ground Grid"
                aria-pressed={environment.showGrid}
                className={`studio-chip px-3 ${
                  environment.showGrid ? 'studio-chip-active' : ''
                }`}
              >
                {environment.showGrid ? 'On' : 'Off'}
              </button>
            </div>
            <div
              className={`flex flex-col gap-1 ${environment.showGrid ? '' : 'opacity-45'}`}
            >
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor={`${idPrefix}-grid-opacity`} className="font-medium">
                  Grid Opacity
                </label>
                <span className="tabular-nums text-[var(--studio-fg-muted)]">
                  {Math.round(environment.gridOpacity * 100)}%
                </span>
              </div>
              <input
                id={`${idPrefix}-grid-opacity`}
                type="range"
                min={0}
                max={1}
                step={0.01}
                disabled={!environment.showGrid}
                value={environment.gridOpacity}
                onChange={(e) =>
                  engine?.updateEnvironment({ gridOpacity: Number(e.target.value) })
                }
                className="studio-slider w-full"
              />
            </div>
          </div>

          <div className="studio-divider-x" aria-hidden="true" />

          {/* Studio Lighting */}
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium">Shadows</span>
              <button
                type="button"
                onClick={() =>
                  engine?.updateEnvironment({ shadowsEnabled: !environment.shadowsEnabled })
                }
                aria-label="Toggle Shadows"
                aria-pressed={environment.shadowsEnabled}
                className={`studio-chip px-3 ${
                  environment.shadowsEnabled ? 'studio-chip-active' : ''
                }`}
              >
                {environment.shadowsEnabled ? 'On' : 'Off'}
              </button>
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor={`${idPrefix}-light-az`} className="font-medium">
                  Light Azimuth
                </label>
                <span className="tabular-nums text-[var(--studio-fg-muted)]">
                  {azimuthDeg}°
                </span>
              </div>
              <input
                id={`${idPrefix}-light-az`}
                type="range"
                min={0}
                max={360}
                step={1}
                value={azimuthDeg}
                onChange={(e) =>
                  engine?.updateEnvironment({
                    lightAzimuth: (Number(e.target.value) * Math.PI) / 180,
                  })
                }
                className="studio-slider w-full"
              />
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor={`${idPrefix}-light-el`} className="font-medium">
                  Light Elevation
                </label>
                <span className="tabular-nums text-[var(--studio-fg-muted)]">
                  {elevationDeg}°
                </span>
              </div>
              <input
                id={`${idPrefix}-light-el`}
                type="range"
                min={5}
                max={89}
                step={1}
                value={elevationDeg}
                onChange={(e) =>
                  engine?.updateEnvironment({
                    lightElevation: (Number(e.target.value) * Math.PI) / 180,
                  })
                }
                className="studio-slider w-full"
              />
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
