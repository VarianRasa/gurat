export interface EngineCommand {
  label: string;
  execute(): void;
  undo(): void;
  actorId?: string;
  targetId?: string;
  baseRevision?: number;
  resultRevision?: number;
}

export interface LocalUndoResult {
  undone: boolean;
  reason?: 'empty' | 'foreign_actor' | 'revision_mismatch';
  conflictTargetId?: string;
  expectedRevision?: number;
  actualRevision?: number;
}

export class CommandHistory {
  private readonly maxSteps: number;
  private undoStack: EngineCommand[] = [];
  private redoStack: EngineCommand[] = [];
  private readonly targetRevisions = new Map<string, number>();
  private pushCount = 0;

  constructor(maxSteps = 100) {
    this.maxSteps = Math.max(0, Math.floor(maxSteps));
  }

  execute(cmd: EngineCommand): void {
    cmd.execute();
    this.pushExecuted(cmd);
  }

  pushExecuted(cmd: EngineCommand): void {
    this.redoStack.length = 0;
    if (cmd.targetId && cmd.resultRevision !== undefined) {
      this.targetRevisions.set(cmd.targetId, cmd.resultRevision);
    }
    if (this.maxSteps === 0) {
      return;
    }
    this.undoStack.push(cmd);
    this.pushCount += 1;
    if (this.undoStack.length > this.maxSteps) {
      this.undoStack.splice(0, this.undoStack.length - this.maxSteps);
    }
  }

  setTargetRevision(targetId: string, revision: number): void {
    if (!targetId || !Number.isSafeInteger(revision) || revision < 0) return;
    this.targetRevisions.set(targetId, revision);
  }

  recordRemoteRevision(targetId: string, revision: number): void {
    if (!targetId || !Number.isSafeInteger(revision) || revision < 0) return;
    const current = this.targetRevisions.get(targetId) ?? 0;
    if (revision >= current) {
      this.targetRevisions.set(targetId, revision);
    }
  }

  getTargetRevision(targetId: string): number {
    return this.targetRevisions.get(targetId) ?? 0;
  }

  undoLocal(actorId?: string): LocalUndoResult {
    const cmd = this.undoStack[this.undoStack.length - 1];
    if (!cmd) {
      return { undone: false, reason: 'empty' };
    }
    if (actorId && cmd.actorId && cmd.actorId !== actorId) {
      return { undone: false, reason: 'foreign_actor' };
    }
    if (cmd.targetId && cmd.resultRevision !== undefined) {
      const actualRevision = this.targetRevisions.get(cmd.targetId) ?? 0;
      if (actualRevision !== cmd.resultRevision) {
        return {
          undone: false,
          reason: 'revision_mismatch',
          conflictTargetId: cmd.targetId,
          expectedRevision: cmd.resultRevision,
          actualRevision,
        };
      }
    }

    this.undoStack.pop();
    cmd.undo();
    if (cmd.targetId && cmd.baseRevision !== undefined) {
      this.targetRevisions.set(cmd.targetId, cmd.baseRevision);
    }
    this.redoStack.push(cmd);
    return { undone: true };
  }

  undo(): boolean {
    return this.undoLocal().undone;
  }

  redo(): boolean {
    const cmd = this.redoStack.pop();
    if (!cmd) {
      return false;
    }
    cmd.execute();
    if (cmd.targetId && cmd.resultRevision !== undefined) {
      this.targetRevisions.set(cmd.targetId, cmd.resultRevision);
    }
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

  getPushCount(): number {
    return this.pushCount;
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.targetRevisions.clear();
  }
}
