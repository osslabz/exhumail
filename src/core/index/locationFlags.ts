import type { MessageFlags } from '../readers/types';

export const LOCATION_FLAG = {
  known: 1,
  read: 2,
  answered: 4,
  flagged: 8,
  deleted: 16,
  forwarded: 32,
} as const;

export function encodeLocationFlags(flags: MessageFlags): number {
  let bits = 0;
  for (const name of Object.keys(LOCATION_FLAG) as (keyof MessageFlags)[]) {
    if (flags[name]) bits |= LOCATION_FLAG[name];
  }
  return bits;
}
