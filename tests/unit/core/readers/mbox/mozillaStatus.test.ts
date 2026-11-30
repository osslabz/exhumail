import { describe, expect, it } from 'vitest';
import {
  UNKNOWN_FLAGS,
  flagsFromMozillaStatus,
} from '../../../../../src/core/readers/mbox/mozillaStatus';
import type { MessageFlags } from '../../../../../src/core/readers/types';

const known = (set: Partial<MessageFlags> = {}): MessageFlags => ({
  ...UNKNOWN_FLAGS,
  known: true,
  ...set,
});

describe('flagsFromMozillaStatus', () => {
  it('marks every flag false and unknown for an absent header', () => {
    expect(UNKNOWN_FLAGS).toEqual({
      known: false,
      deleted: false,
      read: false,
      answered: false,
      flagged: false,
      forwarded: false,
    });
    expect(flagsFromMozillaStatus(undefined)).toEqual(UNKNOWN_FLAGS);
  });

  it.each([
    ['0000', known()],
    ['0001', known({ read: true })],
    ['0003', known({ read: true, answered: true })],
    ['0005', known({ read: true, flagged: true })],
    ['0009', known({ read: true, deleted: true })],
    ['1001', known({ read: true, forwarded: true })],
    [' 0001 ', known({ read: true })],
    ['8000', known()],
    ['00000001', known({ read: true })],
    ['000A', known({ answered: true, deleted: true })],
  ])('reads %j', (value, expected) => {
    expect(flagsFromMozillaStatus(value)).toEqual(expected);
  });

  it.each(['zzzz', '', '  ', '000000001', '0x01'])(
    'treats %j as unknown',
    (value) => {
      expect(flagsFromMozillaStatus(value)).toEqual(UNKNOWN_FLAGS);
    },
  );
});
