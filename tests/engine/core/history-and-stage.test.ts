import { describe, it, expect, vi } from 'vitest';
import { CommandHistory } from '../../../src/engine/core/CommandHistory';
import { StageManager, ENVIRONMENT_PRESETS } from '../../../src/engine/stage/StageManager';

describe('CommandHistory', () => {
  it('executes, undoes, redoes, clears redo on new push, and caps at 100 steps', () => {
    let val = 0;
    const history = new CommandHistory(100);
    for (let i = 0; i < 105; i++) {
      history.execute({
        label: 'inc',
        execute: () => {
          val++;
        },
        undo: () => {
          val--;
        },
      });
    }
    expect(val).toBe(105);
    expect(history.getUndoCount()).toBe(100);
    expect(history.getRedoCount()).toBe(0);
    expect(history.canUndo()).toBe(true);
    expect(history.canRedo()).toBe(false);

    let undoCount = 0;
    while (history.undo()) undoCount++;
    expect(undoCount).toBe(100);
    expect(val).toBe(5);
    expect(history.canUndo()).toBe(false);
    expect(history.canRedo()).toBe(true);
    expect(history.getRedoCount()).toBe(100);

    expect(history.redo()).toBe(true);
    expect(val).toBe(6);
    expect(history.getUndoCount()).toBe(1);
    expect(history.getRedoCount()).toBe(99);

    history.execute({
      label: 'branch',
      execute: () => {
        val += 10;
      },
      undo: () => {
        val -= 10;
      },
    });
    expect(val).toBe(16);
    expect(history.canRedo()).toBe(false);
    expect(history.getRedoCount()).toBe(0);
  });

  it('records already-executed commands via pushExecuted without re-running execute', () => {
    const executeSpy = vi.fn();
    const undoSpy = vi.fn();
    const history = new CommandHistory();

    history.pushExecuted({ label: 'already-done', execute: executeSpy, undo: undoSpy });
    expect(executeSpy).not.toHaveBeenCalled();
    expect(history.getUndoCount()).toBe(1);

    expect(history.undo()).toBe(true);
    expect(undoSpy).toHaveBeenCalledTimes(1);

    expect(history.redo()).toBe(true);
    expect(executeSpy).toHaveBeenCalledTimes(1);
  });

  it('clears redo stack on pushExecuted and respects maxSteps cap', () => {
    const history = new CommandHistory(2);
    const noop = () => {};

    history.pushExecuted({ label: 'c1', execute: noop, undo: noop });
    history.pushExecuted({ label: 'c2', execute: noop, undo: noop });
    history.undo();
    expect(history.canRedo()).toBe(true);

    history.pushExecuted({ label: 'c3', execute: noop, undo: noop });
    expect(history.canRedo()).toBe(false);
    expect(history.getUndoCount()).toBe(2);

    history.pushExecuted({ label: 'c4', execute: noop, undo: noop });
    expect(history.getUndoCount()).toBe(2);

    history.clear();
    expect(history.canUndo()).toBe(false);
    expect(history.canRedo()).toBe(false);
    expect(history.getUndoCount()).toBe(0);
    expect(history.getRedoCount()).toBe(0);
    expect(history.undo()).toBe(false);
    expect(history.redo()).toBe(false);
  });
});

describe('StageManager', () => {
  it('prevents deleting the last group, handles solo visibility, and merges strokes down', () => {
    const stage = new StageManager();
    const g1 = stage.getGroups()[0];
    expect(stage.deleteGroup(g1.id)).toBe(false);

    const g2 = stage.createGroup('Details');
    stage.toggleSoloGroup(g2.id);
    expect(stage.isGroupVisible(g2.id)).toBe(true);
    expect(stage.isGroupVisible(g1.id)).toBe(false);
    stage.toggleSoloGroup(g2.id);
    expect(stage.isGroupVisible(g1.id)).toBe(true);

    const reassigned: Array<[string, string]> = [];
    expect(stage.mergeGroupDown(g2.id, (from, to) => reassigned.push([from, to]))).toBe(true);
    expect(reassigned).toEqual([[g2.id, g1.id]]);
    expect(stage.getGroups()).toHaveLength(1);
    expect(stage.getActiveGroupId()).toBe(g1.id);
  });

  it('applies environment presets including Light Studio and Dark Slate', () => {
    const stage = new StageManager();
    expect(ENVIRONMENT_PRESETS.length).toBeGreaterThanOrEqual(6);
    const ids = ENVIRONMENT_PRESETS.map((p) => p.id);
    expect(ids).toEqual([
      'paper-white',
      'warm-sketch',
      'soft-mist',
      'studio-neutral',
      'dark-slate',
      'midnight',
    ]);
    stage.updateEnvironment({ showGrid: false });
    stage.applyPreset('dark-slate');
    expect(stage.getEnvironment().presetId).toBe('dark-slate');
    expect(stage.getEnvironment().showGrid).toBe(false);

    const prevBg = stage.getEnvironment().backgroundColor;
    stage.applyPreset('nonexistent-preset');
    expect(stage.getEnvironment().presetId).toBe('dark-slate');
    expect(stage.getEnvironment().backgroundColor).toBe(prevBg);
  });

  it('checks isGroupEditable for locked, hidden, non-solo, and missing groups', () => {
    const stage = new StageManager();
    const g1 = stage.getGroups()[0];
    const g2 = stage.createGroup('Background');

    expect(stage.isGroupEditable(g1.id)).toBe(true);
    expect(stage.isGroupEditable('missing')).toBe(false);

    stage.setGroupLocked(g1.id, true);
    expect(stage.isGroupEditable(g1.id)).toBe(false);
    stage.setGroupLocked(g1.id, false);
    expect(stage.isGroupEditable(g1.id)).toBe(true);

    stage.setGroupVisibility(g1.id, false);
    expect(stage.isGroupVisible(g1.id)).toBe(false);
    expect(stage.isGroupEditable(g1.id)).toBe(false);

    // Solo overrides normal visibility for the soloed group and hides others
    stage.toggleSoloGroup(g1.id);
    expect(stage.getSoloGroupId()).toBe(g1.id);
    expect(stage.isGroupVisible(g1.id)).toBe(true);
    expect(stage.isGroupEditable(g1.id)).toBe(true);
    expect(stage.isGroupVisible(g2.id)).toBe(false);
    expect(stage.isGroupEditable(g2.id)).toBe(false);

    stage.toggleSoloGroup(g1.id);
    expect(stage.getSoloGroupId()).toBeNull();
    expect(stage.isGroupVisible(g1.id)).toBe(false);
    expect(stage.isGroupVisible(g2.id)).toBe(true);

    // Soloing a non-existent group is a no-op
    stage.toggleSoloGroup('missing');
    expect(stage.getSoloGroupId()).toBeNull();
  });

  it('reorders groups and handles out-of-bounds or invalid indices safely', () => {
    const stage = new StageManager();
    const g1 = stage.getGroups()[0];
    const g2 = stage.createGroup('Second');
    const g3 = stage.createGroup('Third');

    stage.reorderGroup(g3.id, 0);
    expect(stage.getGroups().map((g) => g.id)).toEqual([g3.id, g1.id, g2.id]);

    stage.reorderGroup(g3.id, 99);
    expect(stage.getGroups().map((g) => g.id)).toEqual([g1.id, g2.id, g3.id]);

    stage.reorderGroup(g2.id, -5);
    expect(stage.getGroups().map((g) => g.id)).toEqual([g2.id, g1.id, g3.id]);

    stage.reorderGroup(g2.id, Number.NaN);
    expect(stage.getGroups().map((g) => g.id)).toEqual([g2.id, g1.id, g3.id]);

    stage.reorderGroup('missing', 1);
    expect(stage.getGroups().map((g) => g.id)).toEqual([g2.id, g1.id, g3.id]);
  });

  it('reassigns active group and clears solo when deleting active or solo group', () => {
    const stage = new StageManager();
    const g1 = stage.getGroups()[0];
    const g2 = stage.createGroup('Layer 2');
    const g3 = stage.createGroup('Layer 3');

    stage.setActiveGroup(g2.id);
    stage.toggleSoloGroup(g2.id);
    expect(stage.deleteGroup(g2.id)).toBe(true);

    expect(stage.getSoloGroupId()).toBeNull();
    expect(stage.getActiveGroupId()).toBe(g1.id);
    expect(stage.getGroups().map((g) => g.id)).toEqual([g1.id, g3.id]);

    // Deleting bottommost active group selects the next remaining group
    stage.setActiveGroup(g1.id);
    expect(stage.deleteGroup(g1.id)).toBe(true);
    expect(stage.getActiveGroupId()).toBe(g3.id);
    expect(stage.deleteGroup('missing')).toBe(false);
  });

  it('duplicates, renames, recolors, and refuses merging bottommost group', () => {
    const stage = new StageManager();
    const g1 = stage.getGroups()[0];
    stage.renameGroup(g1.id, '  Linework  ');
    stage.setGroupColor(g1.id, '#ef4444');
    expect(stage.getGroup(g1.id)?.name).toBe('Linework');
    expect(stage.getGroup(g1.id)?.color).toBe('#ef4444');

    const dup = stage.duplicateGroup(g1.id);
    expect(dup).not.toBeNull();
    expect(dup?.id).not.toBe(g1.id);
    expect(dup?.name).toBe('Linework Copy');
    expect(dup?.color).toBe('#ef4444');
    expect(stage.getActiveGroupId()).toBe(dup?.id);
    expect(stage.duplicateGroup('missing')).toBeNull();

    const reassign = vi.fn();
    expect(stage.mergeGroupDown(g1.id, reassign)).toBe(false);
    expect(reassign).not.toHaveBeenCalled();
  });

  it('serializes and hydrates cleanly, returns detached copies, and handles empty hydrate', () => {
    const stage = new StageManager();
    const g2 = stage.createGroup('Highlights', '#f59e0b');
    stage.setGroupLocked(g2.id, true);
    stage.applyPreset('midnight');
    stage.updateEnvironment({ gridOpacity: 1.5 });
    expect(stage.getEnvironment().gridOpacity).toBe(1);

    const snapshot = stage.serialize();
    // Mutating returned snapshot must not affect internal state
    snapshot.groups[0].name = 'MUTATED';
    snapshot.groups.push({
      id: 'evil',
      name: 'Evil',
      color: '#000000',
      visible: true,
      locked: false,
      parentId: null,
      opacity: 1,
      isReference: false,
    });
    snapshot.environment.backgroundColor = '#ffffff';

    expect(stage.getGroups()).toHaveLength(2);
    expect(stage.getGroups()[0].name).toBe('Group 1');
    expect(stage.getEnvironment().backgroundColor).not.toBe('#ffffff');

    const single = stage.getGroup(g2.id)!;
    single.name = 'MUTATED_AGAIN';
    expect(stage.getGroup(g2.id)?.name).toBe('Highlights');

    // Hydrating into a fresh instance restores state and prevents ID collisions
    const restored = new StageManager();
    const validSnapshot = stage.serialize();
    restored.hydrate(validSnapshot);
    expect(restored.getGroups()).toEqual(validSnapshot.groups);
    expect(restored.getActiveGroupId()).toBe(g2.id);
    expect(restored.getEnvironment()).toEqual(validSnapshot.environment);

    const g3 = restored.createGroup('After Hydrate');
    expect(validSnapshot.groups.map((g) => g.id)).not.toContain(g3.id);
    expect(new Set(restored.getGroups().map((g) => g.id)).size).toBe(3);

    // Empty groups hydrate falls back to a default group
    restored.hydrate({
      groups: [],
      activeGroupId: 'missing',
      environment: validSnapshot.environment,
    });
    expect(restored.getGroups()).toHaveLength(1);
    expect(restored.getActiveGroupId()).toBe(restored.getGroups()[0].id);

    // Hydrating with dangling activeGroupId falls back to first group
    restored.hydrate({
      groups: validSnapshot.groups,
      activeGroupId: 'missing',
      environment: validSnapshot.environment,
    });
    expect(restored.getActiveGroupId()).toBe(validSnapshot.groups[0].id);
  });
});
