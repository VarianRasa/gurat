import { useEffect, useState } from 'react';
import type { GuratEngine } from '../../engine/core/GuratEngine';

export function PanelTools({
  engine,
  independent,
  apply,
  cancel,
}: {
  engine: GuratEngine;
  independent: boolean;
  apply: () => void;
  cancel: () => void;
}) {
  const [snap, setSnap] = useState(() => engine.getSnapshot());
  const [mode, setMode] = useState<'move' | 'rotate' | 'scale'>('move');
  useEffect(() => engine.events.on('snapshot', setSnap), [engine]);
  const group = snap.groups.find((g) => g.id === snap.activeGroupId);
  function shift(axis: number, sign: number) {
    if (!group || group.locked || !group.visible) return;
    engine.setTool('select');
    engine.selectGroupStrokes(group.id);
    engine.setTransformMode(mode);
    const step = sign * (mode === 'rotate' ? Math.PI / 36 : 0.08);
    engine.beginJoystickTransform();
    engine.applyJoystickTransform(
      axis === 0 ? step : 0,
      axis === 1 ? step : 0,
      axis === 2 ? step : 0,
    );
    engine.endJoystickTransform();
  }
  return (
    <>
      <header className="panel-actions">
        <strong>{independent ? 'Independent panel' : 'Linked variation'}</strong>
        <button disabled={!snap.canUndo} onClick={() => engine.undo()}>
          Undo
        </button>
        <button disabled={!snap.canRedo} onClick={() => engine.redo()}>
          Redo
        </button>
        <button onClick={cancel}>Cancel</button>
        <button onClick={apply}>Apply to panel</button>
      </header>
      <div className="panel-tools">
        <section>
          <select
            aria-label="Panel tool"
            value={snap.activeTool}
            onChange={(e) => engine.setTool(e.target.value as 'draw' | 'erase' | 'select')}
          >
            <option value="draw">Draw</option>
            <option value="erase">Erase</option>
            <option value="select">Select</option>
          </select>
          <input
            aria-label="Ink"
            type="color"
            value={snap.material.color}
            onChange={(e) => engine.setMaterialConfig({ color: e.target.value })}
          />
          <input
            aria-label="Brush size"
            type="range"
            min=".005"
            step=".005"
            max=".4"
            value={snap.brushSize}
            onChange={(e) => engine.setBrushSize(+e.target.value)}
          />
          <label>
            Paper
            <input
              aria-label="Panel background"
              type="color"
              value={snap.environment.backgroundColor}
              onChange={(e) => engine.updateEnvironment({ backgroundColor: e.target.value })}
            />
          </label>
        </section>
        {group && (
          <section>
            <select
              aria-label="Pose group"
              value={group.id}
              onChange={(e) => engine.setActiveGroup(e.target.value)}
            >
              {snap.groups.map((g) => (
                <option value={g.id} key={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <button onClick={() => engine.setGroupVisibility(group.id, !group.visible)}>
              {group.visible ? 'Hide' : 'Show'}
            </button>
            <select
              aria-label="Pose transform"
              value={mode}
              onChange={(e) => setMode(e.target.value as typeof mode)}
            >
              <option value="move">Move</option>
              <option value="rotate">Rotate</option>
              <option value="scale">Scale</option>
            </select>
            {(mode === 'scale' ? ['Size'] : ['X', 'Y', 'Z']).map((axis, i) => (
              <span key={axis}>
                <button disabled={!group.visible || group.locked} onClick={() => shift(i, -1)}>
                  {axis} −
                </button>
                <button disabled={!group.visible || group.locked} onClick={() => shift(i, 1)}>
                  {axis} +
                </button>
              </span>
            ))}
          </section>
        )}
      </div>
    </>
  );
}
