import { vi } from 'vitest';

const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype) as {
  set(source: ArrayLike<number>, offset?: number): void;
};

/** Counts the bytes typed-array `set` copies until the spy is restored. */
export function countCopiedBytes(): { readonly bytes: number } {
  const spy = vi.spyOn(typedArrayPrototype, 'set');
  return {
    get bytes() {
      return spy.mock.calls.reduce((sum, [source]) => sum + source.length, 0);
    },
  };
}
