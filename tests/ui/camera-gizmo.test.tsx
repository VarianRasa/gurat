import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  CameraRig,
  getHomeCameraQuaternion,
  type CameraQuaternion,
} from '../../src/engine/core/CameraRig';
import { EventBus } from '../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  GuratEngine,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine';
import {
  CameraCubeWidget,
  projectAxesFromQuaternion,
} from '../../src/ui/components/CameraCubeWidget';
import { useGuratStore } from '../../src/ui/store/useGuratStore';

function createGizmoMockEngine(initialQuat?: CameraQuaternion) {
  const events = new EventBus<GuratEngineEvents>();
  let quat: CameraQuaternion = initialQuat ?? getHomeCameraQuaternion();
  const engine = {
    events,
    getSnapshot: () => createDefaultEngineSnapshot(),
    snapCamera: vi.fn(),
    orbitCamera: vi.fn(),
    getCameraQuaternion: vi.fn(() => quat),
  } as unknown as GuratEngine & {
    snapCamera: ReturnType<typeof vi.fn>;
    orbitCamera: ReturnType<typeof vi.fn>;
    getCameraQuaternion: ReturnType<typeof vi.fn>;
  };

  return {
    engine,
    events,
    emitCameraChange(nextQuat: CameraQuaternion) {
      quat = nextQuat;
      events.emit('cameraChange', nextQuat);
    },
  };
}

describe('Blender-style 3D Camera Navigation Gizmo', () => {
  let detach: (() => void) | null = null;

  afterEach(() => {
    detach?.();
    detach = null;
    cleanup();
  });

  it('projects 3D world axes accurately and depth-sorts back-to-front', () => {
    // Identity quaternion: camera at +Z looking toward origin (Front view)
    const frontAxes = projectAxesFromQuaternion([0, 0, 0, 1]);
    const pz = frontAxes.find((a) => a.id === 'pz')!;
    const nz = frontAxes.find((a) => a.id === 'nz')!;
    const px = frontAxes.find((a) => a.id === 'px')!;
    const py = frontAxes.find((a) => a.id === 'py')!;

    expect(pz.depth).toBeCloseTo(1, 5);
    expect(nz.depth).toBeCloseTo(-1, 5);
    expect(frontAxes[frontAxes.length - 1].id).toBe('pz');
    expect(frontAxes[0].id).toBe('nz');
    expect(px.x).toBeGreaterThan(48); // +X points right
    expect(py.y).toBeLessThan(48); // +Y points up in screen coords

    // Right view (+90 deg around Y): +X faces viewer, +Z points left
    const rig = new CameraRig();
    rig.snapToView('right');
    const rightAxes = projectAxesFromQuaternion(rig.getOrientationQuaternion());
    expect(rightAxes[rightAxes.length - 1].id).toBe('px');
    expect(rightAxes.find((a) => a.id === 'pz')!.x).toBeLessThan(48);
    expect(rightAxes.find((a) => a.id === 'py')!.y).toBeLessThan(48);
  });

  it('orbits the camera when dragging the 3D orb and suppresses click-snap on release', () => {
    const { engine } = createGizmoMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);

    render(<CameraCubeWidget />);
    const orb = screen.getByRole('application', { name: /3d viewport navigation gizmo/i });
    const frontBtn = screen.getByRole('button', { name: /front view/i });

    // Start dragging directly on an axis button
    fireEvent.pointerDown(frontBtn, { pointerId: 7, button: 0, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(window, { pointerId: 7, clientX: 70, clientY: 60 });
    fireEvent.pointerMove(window, { pointerId: 7, clientX: 82, clientY: 66 });
    fireEvent.pointerUp(window, { pointerId: 7, clientX: 82, clientY: 66 });
    // Synthetic click immediately after drag must NOT snap
    fireEvent.click(frontBtn);

    expect(engine.orbitCamera).toHaveBeenCalled();
    expect(engine.snapCamera).not.toHaveBeenCalled();
    expect(orb.className).toContain('cursor-grab');
  });

  it('snaps to requested axis on click and flips to opposite when already aligned', () => {
    const { engine, emitCameraChange } = createGizmoMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);

    render(<CameraCubeWidget />);

    // From Home view, clicking +X snaps to right, +Y to top, +Z to front, -Y to bottom
    fireEvent.click(screen.getByRole('button', { name: /right view/i }));
    expect(engine.snapCamera).toHaveBeenLastCalledWith('right');

    fireEvent.click(screen.getByRole('button', { name: /top view/i }));
    expect(engine.snapCamera).toHaveBeenLastCalledWith('top');

    fireEvent.click(screen.getByRole('button', { name: /bottom view/i }));
    expect(engine.snapCamera).toHaveBeenLastCalledWith('bottom');

    fireEvent.click(screen.getByRole('button', { name: /front view/i }));
    expect(engine.snapCamera).toHaveBeenLastCalledWith('front');

    // Once camera is aligned with Front (+Z identity quaternion), clicking +Z flips to Back
    act(() => {
      emitCameraChange([0, 0, 0, 1]);
    });
    fireEvent.click(screen.getByRole('button', { name: /front view/i }));
    expect(engine.snapCamera).toHaveBeenLastCalledWith('back');

    // Home button always resets to home
    fireEvent.click(screen.getByRole('button', { name: /home view/i }));
    expect(engine.snapCamera).toHaveBeenLastCalledWith('home');
  });

  it('updates live 3D node positions on cameraChange events and supports keyboard orbit', () => {
    const { engine, emitCameraChange } = createGizmoMockEngine([0, 0, 0, 1]);
    detach = useGuratStore.getState().attachEngine(engine);

    render(<CameraCubeWidget />);
    const orb = screen.getByRole('application', { name: /3d viewport navigation gizmo/i });
    const rightBtnBefore = screen.getByRole('button', { name: /right view/i });
    const leftBefore = rightBtnBefore.style.left;

    const rig = new CameraRig();
    rig.snapToView('right');
    act(() => {
      emitCameraChange(rig.getOrientationQuaternion());
    });

    const rightBtnAfter = screen.getByRole('button', { name: /right view/i });
    expect(rightBtnAfter.style.left).not.toBe(leftBefore);
    expect(rightBtnAfter.style.left).toBe('48px'); // centered facing viewer

    fireEvent.keyDown(orb, { key: 'ArrowRight' });
    fireEvent.keyDown(orb, { key: 'ArrowUp' });
    fireEvent.keyDown(orb, { key: 'Home' });
    expect(engine.orbitCamera).toHaveBeenCalledTimes(2);
    expect(engine.snapCamera).toHaveBeenCalledWith('home');
  });

  it('exposes orbitCamera and getCameraQuaternion on GuratEngine.prototype', () => {
    expect(typeof GuratEngine.prototype.orbitCamera).toBe('function');
    expect(typeof GuratEngine.prototype.getCameraQuaternion).toBe('function');
  });
});
