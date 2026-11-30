import { describe, expect, it } from 'vitest';
import type { MessageFlags } from '../../../../../src/core/readers/types';
import { flagsFromTbbStatus } from '../../../../../src/core/readers/tbb/status';

const NONE: MessageFlags = {
  known: true,
  deleted: false,
  read: false,
  answered: false,
  flagged: false,
  forwarded: false,
};

describe('flagsFromTbbStatus', () => {
  it.each<[number, Partial<MessageFlags>]>([
    [0, {}],
    [1, { deleted: true }],
    [2, { read: true }],
    [3, { deleted: true, read: true }],
    [4, { answered: true }],
    [6, { read: true, answered: true }],
    [18, { read: true }],
    [66, { read: true, flagged: true }],
    [130, { read: true, forwarded: true }],
    [134, { read: true, answered: true, forwarded: true }],
    [2050, { read: true }],
    [
      0xffffffff,
      {
        deleted: true,
        read: true,
        answered: true,
        flagged: true,
        forwarded: true,
      },
    ],
  ])('maps status %i', (status, expected) => {
    expect(flagsFromTbbStatus(status)).toEqual({ ...NONE, ...expected });
  });
});
