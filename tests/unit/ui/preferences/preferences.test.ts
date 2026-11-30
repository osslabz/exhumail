import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  browserPreferenceStore,
  readPreference,
  writePreference,
  type PreferenceStore,
} from '../../../../src/ui/preferences/preferences.ts';

function memoryStore(): PreferenceStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
  };
}

const identity = (raw: unknown) => raw;

describe('preferences', () => {
  it('reads what it wrote under the prefix', () => {
    const store = memoryStore();
    writePreference(store, 'layout', { a: 1 });
    expect(store.map.get('exhumail:layout')).toBe('{"a":1}');
    expect(readPreference(store, 'layout', identity)).toEqual({ a: 1 });
  });

  it('ignores invalid or rejected values', () => {
    const store = memoryStore();
    expect(readPreference(store, 'layout', identity)).toBeUndefined();
    store.map.set('exhumail:layout', 'not json');
    expect(readPreference(store, 'layout', identity)).toBeUndefined();
    store.map.set('exhumail:layout', '{"a":1}');
    expect(readPreference(store, 'layout', () => undefined)).toBeUndefined();
    expect(readPreference(undefined, 'layout', identity)).toBeUndefined();
  });

  it('survives a store that throws', () => {
    const store: PreferenceStore = {
      getItem: () => {
        throw new DOMException('denied', 'SecurityError');
      },
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    };
    expect(readPreference(store, 'layout', identity)).toBeUndefined();
    expect(() => writePreference(store, 'layout', { a: 1 })).not.toThrow();
    expect(() => writePreference(undefined, 'layout', { a: 1 })).not.toThrow();
  });
});

describe('browserPreferenceStore', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns window.localStorage', () => {
    const localStorage = memoryStore();
    vi.stubGlobal('window', { localStorage });
    expect(browserPreferenceStore()).toBe(localStorage);
  });

  it('returns undefined when reading localStorage throws', () => {
    vi.stubGlobal('window', {
      get localStorage(): never {
        throw new DOMException('denied', 'SecurityError');
      },
    });
    expect(browserPreferenceStore()).toBeUndefined();
  });
});
