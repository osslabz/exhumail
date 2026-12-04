/** NFC and lower case, so address matching agrees on every machine; `toLocaleLowerCase` would not. */
export function foldCase(value: string): string {
  return value.normalize('NFC').toLowerCase();
}

/** Lower case without diacritics and with final sigma as sigma, as FTS5's unicode61 with remove_diacritics compares letters. */
export function foldCaseAndDiacritics(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll('ς', 'σ');
}
