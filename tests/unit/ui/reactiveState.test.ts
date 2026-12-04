import { describe, expect, it } from 'vitest';
import { reactiveState } from '../../../src/ui/reactiveState.ts';
import { StateStore } from '../../../src/ui/stateStore.ts';

// Vitest resolves svelte/reactivity to the server build, whose createSubscriber does nothing.
describe('reactiveState', () => {
  it('reads the latest state of its source', () => {
    const store = new StateStore({ count: 0 });
    const state = reactiveState(store);
    store.update({ count: 1 });
    expect(state.current).toBe(store.state);
    expect(state.current.count).toBe(1);
  });
});
