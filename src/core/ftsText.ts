import { elementAt } from './indexedAccess';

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

const CJK_LETTER =
  /(?=\p{L})[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}]/u;
const CJK_RUN = new RegExp(`(?:${CJK_LETTER.source})+`, 'gu');

/** True for one code point that is a letter of Han, Hiragana, Katakana or Hangul (by Script_Extensions). */
export function isCjkLetter(character: string): boolean {
  return CJK_LETTER.test(character);
}

// JavaScript's toLowerCase and SQLite's trigram tokenizer use different case tables; these ranges fold alike in both.
const TRIGRAM_FOLDS_LIKE_FOLD_CASE =
  /[\u0020-\u012F\u0131-\u019A\u019C-\u024F\u0370-\u037E\u0380-\u03F2\u03F4-\u04FF\u1E00-\u1EFF]/u;

/** True when the trigram index finds every text whose `foldCase` contains the value's: it has TRIGRAM_MIN_LENGTH code points or more, each folded alike by both. Expects NFC without NUL. */
export function trigramFindsSubstring(value: string): boolean {
  const characters = [...value];
  return (
    characters.length >= TRIGRAM_MIN_LENGTH &&
    characters.every(
      (character) =>
        TRIGRAM_FOLDS_LIKE_FOLD_CASE.test(character) || isCjkLetter(character),
    )
  );
}

/** Each run of CJK letters becomes its overlapping bigrams, space-separated and with a space on each side, so unicode61 makes one token per pair; a lone CJK letter stays one token. */
export function bigramCjkRuns(text: string): string {
  return text.replace(CJK_RUN, (run) => {
    const letters = [...run];
    const bigrams =
      letters.length === 1
        ? letters
        : letters
            .slice(1)
            .map((letter, index) => elementAt(letters, index) + letter);
    return ` ${bigrams.join(' ')} `;
  });
}
