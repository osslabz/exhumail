export const PREFERENCE_PREFIX = 'exhumail:';

export interface PreferenceStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Browsers can deny storage access outright (blocked site data), so even touching it may throw. */
export function browserPreferenceStore(): PreferenceStore | undefined {
  try {
    const store = window.localStorage;
    store.getItem(PREFERENCE_PREFIX);
    return store;
  } catch {
    return undefined;
  }
}

export function readPreference<T>(
  store: PreferenceStore | undefined,
  key: string,
  parse: (raw: unknown) => T | undefined,
): T | undefined {
  try {
    const stored = store?.getItem(PREFERENCE_PREFIX + key);
    return stored == null ? undefined : parse(JSON.parse(stored));
  } catch {
    return undefined;
  }
}

export function writePreference(
  store: PreferenceStore | undefined,
  key: string,
  value: unknown,
): void {
  try {
    store?.setItem(PREFERENCE_PREFIX + key, JSON.stringify(value));
  } catch {
    // Preferences are a convenience: a full or blocked store must not break the app.
  }
}
