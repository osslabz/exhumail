import { describe, expect, it } from 'vitest';
import { StateStore } from '../../../src/ui/stateStore.ts';

interface Sample {
  count: number;
  label: { text: string };
}

const initial = (): Sample => ({ count: 0, label: { text: 'start' } });

describe('StateStore', () => {
  it('hands out the initial state', () => {
    const state = initial();
    expect(new StateStore(state).state).toBe(state);
  });

  it('replaces the state with a copy carrying the change', () => {
    const store = new StateStore(initial());
    const before = store.state;
    store.update({ count: 1 });
    expect(store.state).not.toBe(before);
    expect(store.state.count).toBe(1);
    expect(store.state.label).toBe(before.label);
    expect(before.count).toBe(0);
  });

  it('notifies every listener after the change', () => {
    const store = new StateStore(initial());
    const seen: number[] = [];
    store.subscribe(() => seen.push(store.state.count));
    store.subscribe(() => seen.push(store.state.count * 10));
    store.update({ count: 2 });
    expect(seen).toEqual([2, 20]);
  });

  it('stops notifying a listener that unsubscribed', () => {
    const store = new StateStore(initial());
    let calls = 0;
    const unsubscribe = store.subscribe(() => (calls += 1));
    store.update({ count: 1 });
    unsubscribe();
    store.update({ count: 2 });
    expect(calls).toBe(1);
  });
});
