import type { MessageFlags } from '../types';

const DELETED = 1 << 0;
const READ = 1 << 1;
const ANSWERED = 1 << 2;
const FLAGGED = 1 << 6;
const FORWARDED = 1 << 7;

export function flagsFromTbbStatus(status: number): MessageFlags {
  return {
    known: true,
    deleted: (status & DELETED) !== 0,
    read: (status & READ) !== 0,
    answered: (status & ANSWERED) !== 0,
    flagged: (status & FLAGGED) !== 0,
    forwarded: (status & FORWARDED) !== 0,
  };
}
