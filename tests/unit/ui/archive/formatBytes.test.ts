import { describe, expect, it } from 'vitest';
import { formatBytes } from '../../../../src/ui/archive/formatBytes.ts';

describe('formatBytes', () => {
  it.each([
    [999, '999 B'],
    [1_500, '1.5 kB'],
    [1_500_000, '1.5 MB'],
    [1_100_000_000, '1.1 GB'],
  ])('formats %i as %s', (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected);
  });
});
