import { describe, expect, it } from 'vitest';
import {
  LOCATION_FLAG,
  encodeLocationFlags,
} from '../../../../src/core/index/locationFlags';
import { UNKNOWN_FLAGS } from '../../../../src/core/readers/mbox/mozillaStatus';

describe('encodeLocationFlags', () => {
  it('encodes every flag to its bit', () => {
    expect(
      encodeLocationFlags({
        known: true,
        read: true,
        answered: true,
        flagged: true,
        deleted: true,
        forwarded: true,
      }),
    ).toBe(63);
    expect(encodeLocationFlags(UNKNOWN_FLAGS)).toBe(0);
    expect(encodeLocationFlags({ ...UNKNOWN_FLAGS, known: true })).toBe(1);
    expect(
      encodeLocationFlags({ ...UNKNOWN_FLAGS, known: true, deleted: true }),
    ).toBe(17);
  });

  it('gives each flag its own bit', () => {
    expect(Object.values(LOCATION_FLAG).sort((a, b) => a - b)).toEqual([
      1, 2, 4, 8, 16, 32,
    ]);
  });
});
