import { describe, expect, it } from 'vitest';
import { unknownFolderWarnings } from '../../../../src/core/query/folderWarnings.ts';
import { parseQuery } from '../../../../src/core/query/parseQuery.ts';

const warningsFor = (query: string, folderPaths: readonly string[]) =>
  unknownFolderWarnings(parseQuery(query).ast, folderPaths);

describe('unknownFolderWarnings', () => {
  it('warns about a folder no path contains', () => {
    expect(warningsFor('folder:nowhere x', ['Mail/Inbox'])).toEqual([
      { kind: 'unknown-folder', token: 'nowhere' },
    ]);
  });

  it('matches a part of a path, ignoring case', () => {
    expect(warningsFor('folder:INB', ['Mail/Inbox'])).toEqual([]);
    expect(warningsFor('folder:mail/in', ['Mail/Inbox'])).toEqual([]);
  });

  it('matches a path in the other Unicode form', () => {
    const composed = 'März';
    const decomposed = 'März';
    expect(warningsFor(`folder:${composed}`, [decomposed])).toEqual([]);
    expect(warningsFor(`folder:${decomposed}`, [composed])).toEqual([]);
  });

  it('gives the one empty list for a query without a folder term', () => {
    const none = warningsFor('x from:a', ['Mail/Inbox']);
    expect(none).toEqual([]);
    expect(warningsFor('y', [])).toBe(none);
  });

  it('warns for a negated folder too', () => {
    expect(warningsFor('-folder:nowhere', ['Mail/Inbox'])).toEqual([
      { kind: 'unknown-folder', token: 'nowhere' },
    ]);
  });
});
