import type { Database } from '@sqlite.org/sqlite-wasm';
import { describe, expect, it } from 'vitest';
import {
  bigramCjkRuns,
  TRIGRAM_MAX_LENGTH,
  textSearchOf,
  trigramFindsSubstring,
} from '../../../src/core/ftsText';
import { inTransaction } from '../../../src/core/index/transaction';
import { elementAt } from '../../../src/core/indexedAccess';
import { openTestDatabase } from '../helpers/indexTestDb';

describe('textSearchOf', () => {
  it.each([
    ['rechnung', 'words'],
    ['INV-7', 'words'],
    ['東京', 'words'],
    ['$$$', 'symbols'],
    [':-)', 'symbols'],
    ['😀😀😀', 'symbols'],
    [': )', 'symbols'],
    ['!!', 'none'],
    ['😀', 'none'],
    ['👍🏽', 'none'],
    ['   ', 'none'],
    ['', 'none'],
  ])('searches %j by %s', (value, expected) => {
    expect(textSearchOf(value)).toBe(expected);
  });

  it('searches symbols up to TRIGRAM_MAX_LENGTH code points', () => {
    expect(textSearchOf('😀'.repeat(TRIGRAM_MAX_LENGTH))).toBe('symbols');
    expect(textSearchOf('😀'.repeat(TRIGRAM_MAX_LENGTH + 1))).toBe('none');
  });
});

describe('bigramCjkRuns', () => {
  it.each([
    ['東京都庁', ' 東京 京都 都庁 '],
    ['東', ' 東 '],
    ['abc東京def', 'abc 東京 def'],
    ['ラーメン', ' ラー ーメ メン '],
    ['한국어 문서', ' 한국 국어   문서 '],
    ['𠮷野家', ' 𠮷野 野家 '],
    ['「東京」', '「 東京 」'],
    ['Müller 2020', 'Müller 2020'],
  ])('rewrites %j as %j', (text, expected) => {
    expect(bigramCjkRuns(text)).toBe(expected);
  });
});

const ALL_CODE_POINTS = Array.from(
  { length: 0x10ffff },
  (_, index) => index + 1,
).filter((codePoint) => codePoint < 0xd800 || codePoint > 0xdfff);

/** What `foldCase` makes of the code point alone, after a letter and between letters, since final sigma depends on it. */
function lowerCasings(codePoint: number): string[] {
  const character = String.fromCodePoint(codePoint);
  return [
    character.toLowerCase(),
    `a${character}`.toLowerCase().slice(1),
    `a${character}a`.toLowerCase().slice(1, -1),
  ];
}

/** The code point the trigram tokenizer of `fts_tri` folds each code point to; absent when it drops it. */
function trigramFolds(
  db: Database,
  codePoints: Iterable<number>,
): Map<number, number> {
  db.exec(
    `CREATE VIRTUAL TABLE fts_tri_terms USING fts5vocab(fts_tri, 'instance')`,
  );
  const insert = db.prepare(
    'INSERT INTO fts_tri(rowid, subject) VALUES (?, ?)',
  );
  inTransaction(db, () => {
    for (const codePoint of codePoints) {
      insert.bind([codePoint, `x${String.fromCodePoint(codePoint)}x`]);
      insert.stepReset();
    }
  });
  insert.finalize();
  return new Map(
    db
      .selectArrays('SELECT doc, term FROM fts_tri_terms')
      .map(([doc, term]) => [
        doc as number,
        elementAt([...(term as string)], 1).codePointAt(0) ?? 0,
      ]),
  );
}

describe('trigramFindsSubstring', () => {
  it.each([
    ['mueller', true],
    ['Müller', true],
    ['STRAUẞ', true],
    ['ΟΔΥΣΣΕΥΣ', true],
    ['a_b%c\\', true],
    ['山田太郎', true],
    ['ab', false],
    ['𝒜𝒜𝒜', false],
    ['İnci', false],
    ['q\u0308rs', false],
    ['ᎠᎡᎢ', false],
    ['ᲐᲑᲒ', false],
    ['abc😀', false],
  ])('narrows %j: %s', (value, expected) => {
    expect(trigramFindsSubstring(value)).toBe(expected);
  });

  it('narrows up to TRIGRAM_MAX_LENGTH code points', () => {
    expect(trigramFindsSubstring('山'.repeat(TRIGRAM_MAX_LENGTH))).toBe(true);
    expect(trigramFindsSubstring('山'.repeat(TRIGRAM_MAX_LENGTH + 1))).toBe(
      false,
    );
  });

  it('narrows only characters that foldCase and the trigram tokenizer fold alike', async () => {
    const db = await openTestDatabase();
    try {
      const narrowed = ALL_CODE_POINTS.filter((codePoint) =>
        trigramFindsSubstring(String.fromCodePoint(codePoint).repeat(3)),
      );
      // İ lowers to two code points, U+0308 folds to nothing, SQLite has no case for the other two.
      const foldedApart = [0x130, 0x308, 0x13a0, 0x1c90];
      const lowered = new Set(
        [...narrowed, ...foldedApart].flatMap(lowerCasings),
      );
      const storedByLowerCase = new Map<string, number[]>();
      for (const codePoint of ALL_CODE_POINTS) {
        for (const lower of new Set(lowerCasings(codePoint))) {
          for (const part of new Set(lower)) {
            if (!lowered.has(part)) continue;
            storedByLowerCase.set(part, [
              ...(storedByLowerCase.get(part) ?? []),
              codePoint,
            ]);
          }
        }
      }
      const folds = trigramFolds(
        db,
        new Set([
          ...narrowed,
          ...foldedApart,
          ...[...storedByLowerCase.values()].flat(),
        ]),
      );
      // Then a stored text whose lower case holds the value's holds it code point by code point, folded alike.
      const foldsAlike = (codePoint: number) => {
        const fold = folds.get(codePoint);
        return (
          fold !== undefined &&
          lowerCasings(codePoint).every(
            (lower) =>
              [...lower].length === 1 &&
              (storedByLowerCase.get(lower) ?? []).every(
                (stored) => folds.get(stored) === fold,
              ),
          )
        );
      };
      expect(narrowed.length).toBeGreaterThan(100_000);
      expect(narrowed.filter((codePoint) => !foldsAlike(codePoint))).toEqual(
        [],
      );
      expect(foldedApart.filter(foldsAlike)).toEqual([]);
      expect(
        foldedApart.filter((codePoint) => narrowed.includes(codePoint)),
      ).toEqual([]);
    } finally {
      db.close();
    }
  }, 120_000);
});
