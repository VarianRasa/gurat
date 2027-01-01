import { expect, it, vi } from 'vitest';
import { StudioController, studioShortcut } from '../../src/engine/core/StudioController';

it('keeps ownership until the active path is resolved and finishes once', () => {
  const finish = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
  const activate = vi.fn();
  const controller = new StudioController(finish, activate);
  expect(controller.switchStudio('vector')).toBe(false);
  expect(controller.active).toBe('draw');
  expect(activate).not.toHaveBeenCalled();
  expect(controller.switchStudio('vector')).toBe(true);
  controller.switchStudio('vector');
  expect(activate).toHaveBeenCalledTimes(1);
  expect(activate).toHaveBeenCalledWith('shape');
  expect(finish).toHaveBeenCalledTimes(2);
});

it('remembers tools independently and scopes keyboard input', () => {
  const activate = vi.fn();
  const controller = new StudioController(() => true, activate);
  controller.remember('fill');
  controller.switchStudio('pixel');
  expect(activate).toHaveBeenLastCalledWith('draw');
  controller.switchStudio('draw');
  expect(activate).toHaveBeenLastCalledWith('fill');
  expect(studioShortcut('vector', 'v')).toBe('select');
  expect(studioShortcut('comic', 'b')).toBeUndefined();
});
