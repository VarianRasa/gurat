type EventListener<TPayload> = (payload: TPayload) => void;

export class EventBus<TEvents extends Record<string, unknown>> {
  private readonly listeners = new Map<keyof TEvents, Set<EventListener<unknown>>>();

  on<K extends keyof TEvents>(event: K, listener: EventListener<TEvents[K]>): () => void {
    let bucket = this.listeners.get(event);
    if (!bucket) {
      bucket = new Set<EventListener<unknown>>();
      this.listeners.set(event, bucket);
    }
    const targetBucket = bucket;
    const wrapped = listener as EventListener<unknown>;
    targetBucket.add(wrapped);
    return () => {
      targetBucket.delete(wrapped);
      if (targetBucket.size === 0 && this.listeners.get(event) === targetBucket) {
        this.listeners.delete(event);
      }
    };
  }

  emit<K extends keyof TEvents>(event: K, payload: TEvents[K]): void {
    const bucket = this.listeners.get(event);
    if (!bucket) {
      return;
    }
    for (const listener of Array.from(bucket)) {
      listener(payload);
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
