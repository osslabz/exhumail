import { createSubscriber } from 'svelte/reactivity';
import type { StateSource } from './stateStore';

/** The source's state for Svelte: every read of `current` in an effect, derived or template re-runs when it changes. */
export function reactiveState<T>(source: StateSource<T>): {
  readonly current: T;
} {
  const subscribe = createSubscriber((update) => source.subscribe(update));
  return {
    get current() {
      subscribe();
      return source.state;
    },
  };
}
