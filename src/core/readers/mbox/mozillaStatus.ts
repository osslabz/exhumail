import type { MessageFlags } from '../types';

const READ = 0x0001;
const ANSWERED = 0x0002;
const FLAGGED = 0x0004;
const EXPUNGED = 0x0008;
const FORWARDED = 0x1000;

export const UNKNOWN_FLAGS: Readonly<MessageFlags> = Object.freeze({
  known: false,
  deleted: false,
  read: false,
  answered: false,
  flagged: false,
  forwarded: false,
});

/** `value` is the raw `X-Mozilla-Status` header value, if the header exists. */
export function flagsFromMozillaStatus(
  value: string | undefined,
): MessageFlags {
  const hex = value?.trim();
  if (hex === undefined || !/^[0-9a-f]{1,8}$/i.test(hex)) {
    return { ...UNKNOWN_FLAGS };
  }
  const bits = Number.parseInt(hex, 16);
  return {
    known: true,
    read: (bits & READ) !== 0,
    answered: (bits & ANSWERED) !== 0,
    flagged: (bits & FLAGGED) !== 0,
    deleted: (bits & EXPUNGED) !== 0,
    forwarded: (bits & FORWARDED) !== 0,
  };
}
