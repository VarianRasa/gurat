export interface EngineCommand {
  label: string;
  execute(): void;
  undo(): void;
}

export class CommandHistory {
  private readonly maxSteps: number;
  private undoStack: EngineCommand[] = [];
  private redoStack: EngineCommand[] = [];

  constructor(maxSteps = 100) {
    this.maxSteps = Math.max(0, Math.floor(maxSteps));
  }

  execute(cmd: EngineCommand): void {
    cmd.execute();
    this.pushExecuted(cmd);
  }

  pushExecuted(cmd: EngineCommand): void {
    this.redoStack.length = 0;
    if (this.maxSteps === 0) {
      return;
    }
    this.undoStack.push(cmd);
    if (this.undoStack.length > this.maxSteps) {
      this.undoStack.splice(0, this.undoStack.length - this.maxSteps);
    }
  }

  undo(): boolean {
    const cmd = this.undoStack.pop();
    if (!cmd) {
      return false;
    }
    cmd.undo();
    this.redoStack.push(cmd);
    return true;
  }

  redo(): boolean {
    const cmd = this.redoStack.pop();
    if (!cmd) {
      return false;
    }
    cmd.execute();
    this.undoStack.push(cmd);
    return true;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  getUndoCount(): number {
    return this.undoStack.length;
  }

  getRedoCount(): number {
    return this.redoStack.length;
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}
