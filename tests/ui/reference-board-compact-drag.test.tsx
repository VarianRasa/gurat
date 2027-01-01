import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createDefaultEngineSnapshot, type GuratEngine } from '../../src/engine/core/GuratEngine';
import { ReferenceBoardTray } from '../../src/ui/components/ReferenceBoardTray';
import { useGuratStore } from '../../src/ui/store/useGuratStore';
import referenceBoardSource from '../../src/ui/components/ReferenceBoardTray.tsx?raw';

const SYNTHETIC_ROOM_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mOYO3fuPwAGhQLG+1pK9QAAAABJRU5ErkJggg==';
const SYNTHETIC_WOOD_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mN8w8DwHwAEOgH/g4x9AAAAAElFTkSuQmCC';

afterEach(() => {
  cleanup();
  useGuratStore.setState({ referenceBoardOpen: false, stageOpen: false, handedness: 'right' });
});

function setupReferenceBoardEngine() {
  const snapshot = {
    ...createDefaultEngineSnapshot(),
    referenceSwatches: [
      {
        id: 'sw-room',
        name: 'Room Photo',
        imageDataUrl: SYNTHETIC_ROOM_PNG,
        aspect: 1.5,
        kind: 'reference' as const,
      },
      {
        id: 'sw-oak',
        name: 'Oak Wood',
        imageDataUrl: SYNTHETIC_WOOD_PNG,
        aspect: 1,
        kind: 'texture' as const,
      },
    ],
  };

  const engine = {
    getSnapshot: () => snapshot,
    setActiveFillTexture: vi.fn(),
    updateFillTexture: vi.fn(),
    setTool: vi.fn(),
    pickColorFromReferenceSwatch: vi.fn().mockResolvedValue('#8b5a2b'),
    placeReferenceSwatchIn3D: vi.fn(),
    deleteReferenceSwatch: vi.fn(),
  } as unknown as GuratEngine;

  useGuratStore.setState({
    engine,
    snapshot,
    referenceBoardOpen: true,
    stageOpen: false,
    handedness: 'right',
  });

  return { engine, snapshot };
}

describe('ReferenceBoardTray compact card, draggable handle, and fixed three-dots menu', () => {
  it('supports dragging the Reference Board to reposition it and resetting via button or double-click', () => {
    setupReferenceBoardEngine();
    render(<ReferenceBoardTray />);

    const board = screen.getByLabelText('Reference and Texture Board');
    vi.spyOn(board, 'getBoundingClientRect').mockReturnValue({
      x: 720,
      y: 76,
      left: 720,
      top: 76,
      right: 1092,
      bottom: 436,
      width: 372,
      height: 360,
      toJSON: () => ({}),
    });

    const handle = screen.getByRole('button', { name: 'Move Reference Board' });
    expect(board.style.transform).toBe('');
    expect(screen.queryByRole('button', { name: 'Reset Reference Board position' })).toBeNull();

    fireEvent.pointerDown(handle, {
      pointerId: 1,
      button: 0,
      pointerType: 'mouse',
      clientX: 850,
      clientY: 88,
    });
    fireEvent.pointerMove(handle, {
      pointerId: 1,
      button: 0,
      pointerType: 'mouse',
      clientX: 730,
      clientY: 148,
    });
    fireEvent.pointerUp(handle, {
      pointerId: 1,
      button: 0,
      pointerType: 'mouse',
      clientX: 730,
      clientY: 148,
    });

    expect(board.style.transform).toBe('translate3d(-120px, 60px, 0px)');

    // Reset button appears once moved and docks the board cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Reset Reference Board position' }));
    expect(board.style.transform).toBe('');

    // Keyboard movement + double-click reset
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(board.style.transform).toBe('translate3d(-12px, 0px, 0px)');
    fireEvent.doubleClick(handle);
    expect(board.style.transform).toBe('');
  });

  it('keeps swatch cards compact with a fixed three-dots menu for Trace on 3D Canvas and Remove swatch, closing on Escape or outside click', () => {
    const { engine } = setupReferenceBoardEngine();
    render(<ReferenceBoardTray />);

    // Primary instant actions are directly accessible
    expect(screen.getByRole('button', { name: /Pick Color/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Use Oak Wood as 3D fill texture' })).toBeTruthy();

    // Secondary actions stay tucked inside the three-dots menu by default
    expect(screen.queryByRole('menuitem', { name: 'Trace Room Photo on 3D Canvas' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Remove Room Photo' })).toBeNull();

    // Open three-dots menu for Room Photo
    const optionsBtn = screen.getByRole('button', { name: 'Options for Room Photo' });
    fireEvent.click(optionsBtn);

    const menu = screen.getByRole('menu', { name: 'Actions for Room Photo' });
    expect(menu.style.position).toBe('fixed');

    // Escape closes menu cleanly
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Actions for Room Photo' })).toBeNull();

    // Outside pointerdown closes menu cleanly
    fireEvent.click(optionsBtn);
    expect(screen.getByRole('menu', { name: 'Actions for Room Photo' })).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu', { name: 'Actions for Room Photo' })).toBeNull();

    // Trace on 3D Canvas action wires cleanly and closes menu
    fireEvent.click(optionsBtn);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Trace Room Photo on 3D Canvas' }));
    expect(engine.placeReferenceSwatchIn3D).toHaveBeenCalledWith('sw-room');
    expect(screen.queryByRole('menu', { name: 'Actions for Room Photo' })).toBeNull();

    // Remove swatch action wires cleanly and closes menu
    fireEvent.click(screen.getByRole('button', { name: 'Options for Oak Wood' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove Oak Wood' }));
    expect(engine.deleteReferenceSwatch).toHaveBeenCalledWith('sw-oak');
    expect(screen.queryByRole('menu', { name: 'Actions for Oak Wood' })).toBeNull();

    // Zero em dashes in ReferenceBoardTray source
    expect(referenceBoardSource.includes('\u2014')).toBe(false);
  });
});
