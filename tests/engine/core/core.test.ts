import { describe, it, expect, vi } from 'vitest';
import { EventBus } from '../../../src/engine/core/EventBus';
import { createDefaultMaterial, createDefaultProject } from '../../../src/engine/core/types';

describe('Core types & EventBus', () => {
  it('creates a valid default project with schemaVersion 1 and flat group with parentId null', () => {
    const project = createDefaultProject('proj-1', 'Untitled Sketch');
    expect(project.schemaVersion).toBe(1);
    expect(project.app).toBe('gurat');
    expect(project.id).toBe('proj-1');
    expect(project.name).toBe('Untitled Sketch');
    expect(project.groups).toHaveLength(1);
    expect(project.groups[0].parentId).toBeNull();
    expect(project.activeGroupId).toBe(project.groups[0].id);
    expect(project.activeGuideId).toBeNull();
    expect(project.guides).toEqual([]);
    expect(project.strokes).toEqual([]);
    expect(project.mirror.enabled).toBe(false);
    expect(project.mirror.axis).toBe('x');
  });

  it('defaults project name when omitted', () => {
    const project = createDefaultProject('proj-2');
    expect(project.name).toBe('Untitled Sketch');
    expect(typeof project.updatedAt).toBe('number');
  });

  it('creates default stroke material matching Feather modes and patterns', () => {
    const mat = createDefaultMaterial();
    expect(mat.mode).toBe('shaded');
    expect(mat.pattern).toBe('none');
    expect(mat.opacity).toBe(1);
  });

  it('delivers and unsubscribes typed events on EventBus', () => {
    const bus = new EventBus<{ changed: { count: number } }>();
    const fn = vi.fn();
    const unsub = bus.on('changed', fn);
    bus.emit('changed', { count: 2 });
    unsub();
    bus.emit('changed', { count: 3 });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith({ count: 2 });
  });

  it('supports multiple listeners and clear() on EventBus', () => {
    const bus = new EventBus<{ changed: number; reset: void }>();
    const a = vi.fn();
    const b = vi.fn();
    const c = vi.fn();
    bus.on('changed', a);
    bus.on('changed', b);
    bus.on('reset', c);
    bus.emit('changed', 7);
    expect(a).toHaveBeenCalledWith(7);
    expect(b).toHaveBeenCalledWith(7);

    bus.clear();
    bus.emit('changed', 8);
    bus.emit('reset', undefined);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(c).not.toHaveBeenCalled();
  });

  it('ignores stale unsubscribe after clear() so new listeners remain subscribed', () => {
    const bus = new EventBus<{ changed: number }>();
    const fn1 = vi.fn();
    const fn2 = vi.fn();
    const staleUnsub = bus.on('changed', fn1);
    bus.clear();
    bus.on('changed', fn2);
    staleUnsub();
    bus.emit('changed', 42);
    expect(fn1).not.toHaveBeenCalled();
    expect(fn2).toHaveBeenCalledTimes(1);
    expect(fn2).toHaveBeenCalledWith(42);
  });
});
