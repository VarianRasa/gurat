import type { ToolId } from './types';

export type StudioId = 'draw' | 'vector' | 'pixel' | 'comic';

type Studio = {
  label: string;
  tools: Partial<Record<ToolId, string>>;
};

export const studios: Record<StudioId, Studio> = {
  draw: { label: 'Draw', tools: { draw: 'b', shape: 'u', fill: 'f', erase: 'e', vacuum: 'v', select: 's', liquify: 'l', eyedropper: 'i' } },
  vector: { label: 'Vector', tools: { pen: 'p', shape: 'u', draw: 'n', select: 'v', fill: 'f', erase: 'e', eyedropper: 'i' } },
  pixel: { label: 'Pixel', tools: { retouch: 'r', draw: 'b', erase: 'e', fill: 'f', select: 's', liquify: 'l', eyedropper: 'i' } },
  comic: { label: 'Comic', tools: { select: 'v' } },
};

export function studioShortcut(studio: StudioId, key: string): ToolId | undefined {
  const tools = studios[studio].tools;
  return (Object.keys(tools) as ToolId[]).find(tool => tools[tool] === key);
}

export class StudioController {
  private current: StudioId = 'draw';
  private readonly lastTool: Record<StudioId, ToolId> = {
    draw: 'draw', vector: 'shape', pixel: 'draw', comic: 'select',
  };

  constructor(
    private readonly finish: () => boolean,
    private readonly activate: (tool: ToolId) => void,
  ) {}

  get active(): StudioId {
    return this.current;
  }

  remember(tool: ToolId): void {
    if (tool !== 'eyedropper' && studios[this.current].tools[tool]) {
      this.lastTool[this.current] = tool;
    }
  }

  switchStudio(id: StudioId): boolean {
    if (this.current === id) return true;
    if (!this.finish()) return false;
    this.current = id;
    this.activate(this.lastTool[id]);
    return true;
  }
}
