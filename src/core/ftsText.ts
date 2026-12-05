import { elementAt } from './indexedAccess';

/** What FTS5's unicode61 tokenizer keeps as token characters. */
export const WORD_CHARACTER = /[\p{L}\p{N}\p{Co}]/u;
/** FTS5's trigram tokenizer matches nothing shorter. */
const TRIGRAM_MIN_LENGTH = 3;
/** FTS5 runs out of memory on a longer phrase when a stored text holds the run. */
export const TRIGRAM_MAX_LENGTH = 1000;

export type TextSearch = 'words' | 'symbols' | 'none';

/** By words in every column, by trigram in subject and addresses, or not at all. Expects NFC without NUL. */
export function textSearchOf(value: string): TextSearch {
  if (WORD_CHARACTER.test(value)) return 'words';
  if (value.trim() === '') return 'none';
  return fitsTrigramPhrase(value) ? 'symbols' : 'none';
}

/** True for TRIGRAM_MIN_LENGTH to TRIGRAM_MAX_LENGTH code points, which the trigram index matches as one phrase. */
export function fitsTrigramPhrase(value: string): boolean {
  const length = [...value].length;
  return length >= TRIGRAM_MIN_LENGTH && length <= TRIGRAM_MAX_LENGTH;
}

const CJK_LETTER =
  /(?=\p{L})[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}]/u;
const CJK_RUN = new RegExp(`(?:${CJK_LETTER.source})+`, 'gu');

/** True for one code point that is a letter of Han, Hiragana, Katakana or Hangul (by Script_Extensions). */
export function isCjkLetter(character: string): boolean {
  return CJK_LETTER.test(character);
}

// SQLite's trigram tokenizer has its own case tables; checked against the test runtime, newer Unicode may differ.
const TRIGRAM_FOLDS_LIKE_FOLD_CASE =
  /[\u0020-\u012F\u0131-\u019A\u019C-\u024F\u0370-\u037E\u0380-\u03F2\u03F4-\u04FF\u1E00-\u1EFF]/u;

/** True when the trigram index finds every text whose `foldCase` contains the value's. Expects NFC without NUL. */
export function trigramFindsSubstring(value: string): boolean {
  return (
    fitsTrigramPhrase(value) &&
    [...value].every(
      (character) =>
        TRIGRAM_FOLDS_LIKE_FOLD_CASE.test(character) || isCjkLetter(character),
    )
  );
}

/** Spaced overlapping bigrams of each CJK run, so unicode61 makes one token per pair; a lone CJK letter stays one. */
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
