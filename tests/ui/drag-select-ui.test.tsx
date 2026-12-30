import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { EventBus } from '../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine';
import { BottomContextDock } from '../../src/ui/components/BottomContextDock';
import { BrushSidebar } from '../../src/ui/components/BrushSidebar';
import { useGuratStore } from '../../src/ui/store/useGuratStore';

function createSelectMockEngine(overrides: Partial<EngineSnapshot> = {}) {
  const events = new EventBus<GuratEngineEvents>();
  let snapshot: EngineSnapshot = {
    ...createDefaultEngineSnapshot(),
    ...overrides,
  };

  const engine = {
    events,
    getSnapshot: () => snapshot,
    setSelectDragMode: vi.fn((mode: EngineSnapshot['selectDragMode']) => {
      snapshot = { ...snapshot, selectDragMode: mode };
      events.emit('snapshot', snapshot);
    }),
    setMirror: vi.fn(),
    setTool: vi.fn(),
    clearSelection: vi.fn(),
  } as unknown as GuratEngine & {
    setSelectDragMode: ReturnType<typeof vi.fn>;
  };

  return { engine };
}

describe('Drag Select UI (Lasso | Box toggle)', () => {
  let detach: (() => void) | null = null;

  afterEach(() => {
    detach?.();
    detach = null;
    cleanup();
  });

  it('shows Lasso/Box contextual toggle on BrushSidebar when Select is active and in BottomContextDock when strokes are selected', () => {
    const { engine } = createSelectMockEngine({
      activeTool: 'select',
      selectDragMode: 'lasso',
    });
    detach = useGuratStore.getState().attachEngine(engine);

    const { rerender } = render(
      <>
        <BrushSidebar />
        <BottomContextDock />
      </>,
    );

    const railToggle = screen.getByRole('button', { name: /drag select: lasso/i });
    fireEvent.click(railToggle);
    expect(engine.setSelectDragMode).toHaveBeenCalledWith('box');

    const boxToggle = screen.getByRole('button', { name: /drag select: box/i });
    fireEvent.click(boxToggle);
    expect(engine.setSelectDragMode).toHaveBeenCalledWith('lasso');

    // When strokes are selected, BottomContextDock also shows Lasso/Box toggles
    detach();
    const withSel = createSelectMockEngine({
      activeTool: 'select',
      selectDragMode: 'lasso',
      selectedStrokeIds: ['s-1'],
    });
    detach = useGuratStore.getState().attachEngine(withSel.engine);
    rerender(
      <>
        <BrushSidebar />
        <BottomContextDock />
      </>,
    );

    const lassoBtn = screen.getByRole('button', { name: /lasso select/i });
    const boxBtn = screen.getByRole('button', { name: /box select/i });
    expect(lassoBtn.getAttribute('aria-pressed')).toBe('true');
    expect(boxBtn.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(boxBtn);
    expect(withSel.engine.setSelectDragMode).toHaveBeenCalledWith('box');
  });

  it('hides Lasso and Box toggles when Draw tool is active', () => {
    const { engine } = createSelectMockEngine({
      activeTool: 'draw',
    });
    detach = useGuratStore.getState().attachEngine(engine);

    render(
      <>
        <BrushSidebar />
        <BottomContextDock />
      </>,
    );
    expect(screen.queryByRole('button', { name: /drag select:/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /lasso select/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /box select/i })).toBeNull();
  });
});
