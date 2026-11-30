import type { MessageFlags } from '../readers/types';

export const LOCATION_FLAG = {
  known: 1,
  read: 2,
  answered: 4,
  flagged: 8,
  deleted: 16,
  forwarded: 32,
} as const satisfies Record<keyof MessageFlags, number>;

export function encodeLocationFlags(flags: MessageFlags): number {
  return (
    (flags.known ? LOCATION_FLAG.known : 0) |
    (flags.read ? LOCATION_FLAG.read : 0) |
    (flags.answered ? LOCATION_FLAG.answered : 0) |
    (flags.flagged ? LOCATION_FLAG.flagged : 0) |
    (flags.deleted ? LOCATION_FLAG.deleted : 0) |
    (flags.forwarded ? LOCATION_FLAG.forwarded : 0)
  );
}
