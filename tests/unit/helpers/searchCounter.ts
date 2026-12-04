import { vi } from 'vitest';

const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype) as {
  indexOf(searchElement: number, fromIndex?: number): number;
};

/** Counts the bytes typed-array `indexOf` looks at until the spy is restored. */
export function countSearchedBytes(): { readonly bytes: number } {
  const spy = vi.spyOn(typedArrayPrototype, 'indexOf');
  return {
    get bytes() {
      return spy.mock.calls.reduce((sum, [, fromIndex = 0], i) => {
        const { length } = spy.mock.contexts[i] as ArrayLike<number>;
        const result = spy.mock.results[i]?.value as number;
        return sum + (result === -1 ? length : result + 1) - fromIndex;
      }, 0);
    },
  };
}
