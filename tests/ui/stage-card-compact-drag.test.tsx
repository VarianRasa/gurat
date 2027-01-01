import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createDefaultEngineSnapshot, type GuratEngine } from '../../src/engine/core/GuratEngine';
import { useGuratStore } from '../../src/ui/store/useGuratStore';
import { StageDrawer } from '../../src/ui/components/StageDrawer';

afterEach(() => {
  cleanup();
  useGuratStore.setState({ stageOpen: false, stageTab: 'groups', handedness: 'right' });
});

function setupStageEngine() {
  const snapshot = {
    ...createDefaultEngineSnapshot(),
    groups: [
      {
        id: 'group-1',
        name: 'Group 1',
        parentId: null,
        visible: true,
        locked: false,
        opacity: 1,
        color: '#2563eb',
        isReference: false,
      },
      {
        id: 'group-2',
        name: 'Group 2',
        parentId: null,
        visible: true,
        locked: false,
        opacity: 0.85,
        color: '#10b981',
        isReference: false,
      },
    ],
    activeGroupId: 'group-1',
  };

  const engine = {
    getSnapshot: () => snapshot,
    setActiveGroup: vi.fn(),
    renameGroup: vi.fn(),
    setGroupColor: vi.fn(),
    setGroupVisibility: vi.fn(),
    setGroupLocked: vi.fn(),
    setGroupOpacity: vi.fn(),
    setGroupModifiers: vi.fn(),
    selectGroupStrokes: vi.fn(),
    toggleGroupReference: vi.fn(),
    toggleSoloGroup: vi.fn(),
    reorderGroup: vi.fn(),
    duplicateGroup: vi.fn(),
    mergeGroupDown: vi.fn(),
    deleteGroup: vi.fn(),
    createGroup: vi.fn(),
  } as unknown as GuratEngine;

  useGuratStore.setState({
    engine,
    snapshot,
    stageOpen: true,
    stageTab: 'groups',
    handedness: 'right',
  });

  return { engine, snapshot };
}

describe('StageDrawer compact card redesign, three-dots overflow menu, and drag positioning', () => {
  it('keeps Group card compact by moving secondary actions into the three-dots menu and closes on Escape', () => {
    const { engine } = setupStageEngine();
    render(<StageDrawer />);

    // Secondary actions are hidden from the card body by default
    expect(screen.queryByRole('menuitem', { name: 'Duplicate Group 1' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Delete Group 1' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Select all in Group 1' })).toBeNull();

    // Primary controls remain directly visible on the compact card
    expect(screen.getByRole('button', { name: 'Hide Group 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Lock Group 1' })).toBeTruthy();
    expect(screen.getByLabelText('Opacity for Group 1')).toBeTruthy();

    // Open three-dots menu for Group 2 and test actions
    const moreBtn = screen.getByRole('button', { name: 'Options for Group 2' });
    fireEvent.click(moreBtn);
    expect(screen.getByRole('menu', { name: 'Actions for Group 2' })).toBeTruthy();

    fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate Group 2' }));
    expect(engine.duplicateGroup).toHaveBeenCalledWith('group-2');
    // Menu closes after action
    expect(screen.queryByRole('menu', { name: 'Actions for Group 2' })).toBeNull();

    // Reopen and verify Escape closes menu cleanly
    fireEvent.click(moreBtn);
    expect(screen.getByRole('menu', { name: 'Actions for Group 2' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Actions for Group 2' })).toBeNull();

    // Reopen and verify Solo, Select, Merge Down, Move Up, and Delete wire cleanly
    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Solo Group 2' }));
    expect(engine.toggleSoloGroup).toHaveBeenCalledWith('group-2');

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Select all in Group 2' }));
    expect(engine.selectGroupStrokes).toHaveBeenCalledWith('group-2');

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Merge Group 2 down' }));
    expect(engine.mergeGroupDown).toHaveBeenCalledWith('group-2');

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete Group 2' }));
    expect(engine.deleteGroup).toHaveBeenCalledWith('group-2');
  });

  it('supports dragging the Stage panel card to reposition it and resetting position', () => {
    setupStageEngine();
    render(<StageDrawer />);

    const panel = screen.getByLabelText('Stage panel');
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({
      x: 680,
      y: 80,
      left: 680,
      top: 80,
      right: 992,
      bottom: 500,
      width: 312,
      height: 420,
      toJSON: () => ({}),
    });

    const handle = screen.getByRole('button', { name: 'Move Stage drawer' });
    expect(panel.style.transform).toBe('');

    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, pointerType: 'mouse', clientX: 800, clientY: 90 });
    fireEvent.pointerMove(handle, { pointerId: 1, button: 0, pointerType: 'mouse', clientX: 680, clientY: 140 });
    fireEvent.pointerUp(handle, { pointerId: 1, button: 0, pointerType: 'mouse', clientX: 680, clientY: 140 });

    expect(panel.style.transform).toBe('translate3d(-120px, 50px, 0px)');

    // Reset button appears once moved and snaps back cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Reset Stage position' }));
    expect(panel.style.transform).toBe('');
  });

  it('supports drag-and-drop reordering of Group cards', () => {
    const { engine } = setupStageEngine();
    const { container } = render(<StageDrawer />);

    const card1 = container.querySelector('[data-group-card="group-1"]') as HTMLElement;
    const card2 = container.querySelector('[data-group-card="group-2"]') as HTMLElement;
    expect(card1).toBeTruthy();
    expect(card2).toBeTruthy();

    vi.spyOn(card1, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 100,
      left: 0,
      top: 100,
      right: 280,
      bottom: 144,
      width: 280,
      height: 44,
      toJSON: () => ({}),
    });

    const dataTransfer = {
      effectAllowed: 'move',
      dropEffect: 'move',
      setData: vi.fn(),
      getData: vi.fn(() => 'group-2'),
    };

    fireEvent.dragStart(card2, { dataTransfer });
    fireEvent.dragOver(card1, { dataTransfer, clientY: 108 });
    fireEvent.drop(card1, { dataTransfer, clientY: 108 });
    fireEvent.dragEnd(card2, { dataTransfer });

    expect(engine.reorderGroup).toHaveBeenCalledWith('group-2', 0);
  });
});
