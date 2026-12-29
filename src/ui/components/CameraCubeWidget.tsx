import { Home } from 'lucide-react';
import type { ViewPreset } from '../../engine/core/CameraRig';
import { useGuratStore } from '../store/useGuratStore';

const VIEW_BUTTONS: Array<{ preset: ViewPreset; short: string; label: string }> = [
  { preset: 'front', short: 'F', label: 'Front view' },
  { preset: 'top', short: 'T', label: 'Top view' },
  { preset: 'right', short: 'R', label: 'Right view' },
  { preset: 'left', short: 'L', label: 'Left view' },
  { preset: 'back', short: 'B', label: 'Back view' },
];

export function CameraCubeWidget() {
  const engine = useGuratStore((s) => s.engine);

  return (
    <div
      aria-label="Camera orientation"
      className="pointer-events-none fixed bottom-4 right-3 z-20 hidden sm:block sm:right-4"
    >
      <div className="studio-pill pointer-events-auto flex flex-col items-center gap-1 rounded-2xl p-1.5">
        <div className="grid grid-cols-3 gap-0.5">
          <button
            type="button"
            onClick={() => engine?.snapCamera('home')}
            aria-label="Home view"
            title="Home view (Reset camera)"
            className="studio-btn h-10 w-10 rounded-xl"
          >
            <Home className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
          {VIEW_BUTTONS.map((btn) => (
            <button
              key={btn.preset}
              type="button"
              onClick={() => engine?.snapCamera(btn.preset)}
              aria-label={btn.label}
              title={btn.label}
              className="studio-btn h-10 w-10 rounded-xl text-[11px] font-semibold tracking-tight text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]"
            >
              {btn.short}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
