/** NFC and lower case, so address matching agrees on every machine; `toLocaleLowerCase` would not. */
export function foldCase(value: string): string {
  return value.normalize('NFC').toLowerCase();
}
