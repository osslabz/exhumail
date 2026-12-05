import { describe, expect, it } from 'vitest';
import { formatBytes } from '../../../../src/ui/archive/formatBytes.ts';

describe('formatBytes', () => {
  it.each([
    [999, '999 B'],
    [1_500, '1.5 kB'],
    [1_500_000, '1.5 MB'],
    [1_100_000_000, '1.1 GB'],
    [999_949, '999.9 kB'],
    [999_950, '1.0 MB'],
    [999_950_000, '1.0 GB'],
    [1_500_000_000_000, '1500.0 GB'],
  ])('formats %i as %s', (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected);
  });
});
