/** A model that hands out its state as an immutable snapshot and says when it was replaced. */
export interface StateSource<T> {
  readonly state: T;
  /** Calls `listener` after each replacement; returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
}

export class StateStore<T extends object> implements StateSource<T> {
  private current: T;
  private readonly listeners = new Set<() => void>();

  constructor(initial: T) {
    this.current = initial;
  }

  get state(): T {
    return this.current;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Replaces the snapshot with a copy carrying `change`, then notifies every listener. */
  update(change: Partial<T>): void {
    this.current = { ...this.current, ...change };
    this.listeners.forEach((listener) => listener());
  }
}
