/** What FTS5's unicode61 tokenizer keeps as token characters. */
export const WORD_CHARACTER = /[\p{L}\p{N}\p{Co}]/u;
/** FTS5's trigram tokenizer matches nothing shorter. */
export const TRIGRAM_MIN_LENGTH = 3;

export type TextSearch = 'words' | 'symbols' | 'none';

/** How a term is searched: by words in every column, by trigram in subject and addresses, or not at all. Expects NFC without NUL. */
export function textSearchOf(value: string): TextSearch {
  if (WORD_CHARACTER.test(value)) return 'words';
  if (value.trim() === '') return 'none';
  return [...value].length >= TRIGRAM_MIN_LENGTH ? 'symbols' : 'none';
}
