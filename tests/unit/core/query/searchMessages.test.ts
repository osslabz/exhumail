import type { Database } from '@sqlite.org/sqlite-wasm';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  MessageParseError,
  QueryTooComplexError,
} from '../../../../src/core/errors';
import { indexArchive } from '../../../../src/core/index/indexer';
import { parseMessage } from '../../../../src/core/parse/parseMessage';
import type { QueryWarning } from '../../../../src/core/query/ast';
import type { SearchSort } from '../../../../src/core/query/compileQuery';
import {
  buildHitList,
  hitListKey,
  MAX_PAGE_SIZE,
  pageOfHitList,
  searchMessages,
  type SearchRequest,
} from '../../../../src/core/query/searchMessages';
import {
  corpusMessage,
  mbox,
  mboxWith,
  memoryMailboxFile,
  testDeps,
} from '../../helpers/corpusMessage';
import { buildExpungedCopyIndex } from '../../helpers/expungedCopyIndex';
import {
  initTestSqlite,
  openPreparedDatabase,
  openTestDatabase,
} from '../../helpers/indexTestDb';
import { buildQueryCorpus, subjectKeys } from '../../helpers/queryCorpus';
import { SEPARATORS } from '../../../../scripts/fixtures/mboxCases';
import { queryTextArbitrary } from './queryArbitraries';

const defaults: SearchRequest = {
  query: '',
  sort: 'newest',
  offset: 0,
  limit: 50,
  includeDeleted: false,
  withTotal: true,
  timeZone: 'UTC',
};

describe('searchMessages on the corpus', () => {
  let db: Database;

  beforeAll(async () => {
    db = await buildQueryCorpus();
  });

  afterAll(() => {
    db.close();
  });

  function keys(query: string, overrides: Partial<SearchRequest> = {}) {
    const response = searchMessages(db, { ...defaults, query, ...overrides });
    const found = subjectKeys(response.rows);
    expect(response.total).toBe(found.length);
    return found;
  }

  it.each([
    ['', ['M5', 'M8', 'M3', 'M2', 'M1', 'M7', 'M6']],
    ['muller', ['M1']],
    ['"quarterly report"', ['M2']],
    ['rech*', ['M1', 'M7', 'M6']],
    ['from:alice', ['M8', 'M3', 'M2', 'M6']],
    ['from:müller', ['M1']],
    ['to:builder', ['M8']],
    ['cc:carol', ['M2']],
    ['subject:report', ['M8', 'M2']],
    ['folder:archiv', ['M3', 'M2', 'M7']],
    ['has:attachment', ['M5', 'M2']],
    ['is:unread', ['M8', 'M6']],
    ['is:flagged', ['M3']],
    ['is:deleted', ['M4']],
    ['termin', []],
    ['invoice -urgent', ['M7']],
    ['-from:alice', ['M5', 'M1', 'M7']],
    ['meeting OR termin', ['M3']],
    ['-is:unread', ['M5', 'M3', 'M2', 'M1', 'M7']],
    ['report has:attachment', ['M2']],
    ['from:alice is:unread after:2020', ['M8']],
    ['after:2020-01-10', ['M5', 'M8', 'M3', 'M2']],
    ['from:alice invoice OR urgent', []],
    ['invoice OR urgent from:alice', []],
    ['has:attachment meeting OR budget', []],
    ['meeting OR budget has:attachment', []],
  ])('finds %j', (query, expected) => {
    expect(keys(query)).toEqual(expected);
  });

  describe('folder filter', () => {
    it('filters by an exact folder path', () => {
      const folderPath = 'Mail/Local Folders/Inbox/Archiv';
      expect(keys('', { folderPath })).toEqual(['M3', 'M2', 'M7']);
      expect(keys('quarterly', { folderPath })).toEqual(['M2']);
    });

    it('does not include subfolders', () => {
      expect(keys('', { folderPath: 'Mail/Local Folders/Inbox' })).toEqual([
        'M8',
        'M2',
        'M1',
      ]);
    });

    it('matches the raw NFD folder path', () => {
      const folderPath = 'ImapMail/imap.example.com/Büro'.normalize('NFD');
      expect(keys('', { folderPath })).toEqual(['M5', 'M6']);
      expect(keys('', { folderPath: 'nope' })).toEqual([]);
    });

    it('counts the deleted messages the view hides', () => {
      const hidden = (query: string, overrides: Partial<SearchRequest> = {}) =>
        searchMessages(db, { ...defaults, query, ...overrides }).hiddenDeleted;
      expect(hidden('')).toBe(1);
      expect(hidden('', { includeDeleted: true })).toBeUndefined();
      expect(hidden('is:deleted')).toBeUndefined();
      expect(hidden('', { withTotal: false })).toBeUndefined();
      expect(hidden('', { folderPath: 'Mail/Local Folders/Inbox' })).toBe(1);
      expect(
        hidden('', { folderPath: 'Mail/Local Folders/Inbox/Archiv' }),
      ).toBe(0);
    });
  });

  it('shows deleted messages when asked', () => {
    expect(keys('termin', { includeDeleted: true })).toEqual(['M4']);
  });

  describe('oldest first', () => {
    it('sorts oldest first with undated messages last', () => {
      expect(keys('', { sort: 'oldest' })).toEqual([
        'M7',
        'M1',
        'M2',
        'M3',
        'M8',
        'M5',
        'M6',
      ]);
    });

    it('includes deleted messages in date order', () => {
      expect(keys('', { sort: 'oldest', includeDeleted: true })).toEqual([
        'M7',
        'M1',
        'M2',
        'M3',
        'M8',
        'M5',
        'M4',
        'M6',
      ]);
    });

    it('sorts search hits by date, ignoring rank', () => {
      const newest = keys('report', { sort: 'newest' });
      expect(newest.length).toBeGreaterThan(1);
      expect(keys('report', { sort: 'oldest' })).toEqual(newest.reverse());
    });

    it('combines the oldest sort with a folder', () => {
      expect(
        keys('', {
          sort: 'oldest',
          folderPath: 'Mail/Local Folders/Inbox/Archiv',
        }),
      ).toEqual(['M7', 'M2', 'M3']);
    });
  });

  it('ranks the bm25 hit before the trigram-only hit', () => {
    expect(keys('rechnung', { sort: 'relevance' })).toEqual(['M1', 'M7']);
  });

  it('falls back to date order without free text under relevance', () => {
    expect(keys('from:alice', { sort: 'relevance' })).toEqual([
      'M8',
      'M3',
      'M2',
      'M6',
    ]);
  });

  it('finds every hit of an OR under relevance', () => {
    expect(keys('quarterly OR invoice', { sort: 'relevance' }).sort()).toEqual([
      'M2',
      'M5',
      'M7',
      'M8',
    ]);
  });

  it('folder: matches NFD paths with NFC input', () => {
    expect(keys('folder:büro'.normalize('NFC'))).toEqual(['M5', 'M6']);
  });

  it('folder: folds the case of non-ASCII letters', () => {
    expect(keys('folder:BÜRO')).toEqual(['M5', 'M6']);
    expect(keys('folder:BÜRO'.normalize('NFD'))).toEqual(['M5', 'M6']);
  });

  it('matches an NFD query against an NFC-indexed subject', () => {
    expect(keys('subject:märz'.normalize('NFD'))).toEqual(['M1']);
  });

  it('from: folds the case of non-ASCII letters', () => {
    expect(keys('from:MÜLLER')).toEqual(['M1']);
  });

  it.each([
    "'); DROP TABLE message; --",
    'NEAR(a b)',
    'a AND b',
    '^x',
    'subject:(a',
  ])('treats SQL and FTS5 syntax as text: %j', (query) => {
    expect(() => keys(query)).not.toThrow();
    expect(db.selectValue('SELECT count(*) FROM message')).toBe(8);
  });

  it('treats whitespace alone as no term', () => {
    expect(keys('   ')).toEqual(keys(''));
  });

  it.each<[string, string, QueryWarning[]?]>([
    ['"  "', '"  "'],
    ['"-"', '"-"'],
    ['subject:"!!"', 'subject:!!'],
    ['😀', '😀'],
    [':)', '":)"', [{ kind: 'unmatched-parenthesis', token: ')' }]],
  ])('finds nothing for %j and warns', (query, token, parseWarnings = []) => {
    const response = searchMessages(db, { ...defaults, query });
    expect(response.rows).toEqual([]);
    expect(response.total).toBe(0);
    expect(response.warnings).toEqual([
      ...parseWarnings,
      { kind: 'unsearchable-term', token },
    ]);
  });

  it('excludes nothing for a negated term it cannot search', () => {
    expect(keys('-"  "')).toEqual(keys(''));
    expect(
      searchMessages(db, { ...defaults, query: '-"  "' }).warnings,
    ).toEqual([{ kind: 'unsearchable-term', token: '-"  "' }]);
  });

  it('combines a term it cannot search as no hits', () => {
    expect(keys('meeting OR "..."')).toEqual(keys('meeting'));
    expect(keys('meeting OR !!')).toEqual(keys('meeting'));
    expect(keys('meeting !!')).toEqual([]);
  });

  it('searches quotes, asterisks and colons inside a phrase as text', () => {
    expect(() => keys('"a*b:c-d NEAR e"')).not.toThrow();
    expect(() => keys('x"y')).not.toThrow();
  });

  it('leaves out the total unless asked for it', () => {
    const { withTotal, ...withoutTotal } = defaults;
    expect(withTotal).toBe(true);
    const response = searchMessages(db, withoutTotal);
    expect(response.rows).toHaveLength(7);
    expect(response.total).toBeUndefined();
    expect(
      searchMessages(db, { ...withoutTotal, withTotal: false }).total,
    ).toBeUndefined();
  });

  it('reports warnings', () => {
    expect(
      searchMessages(db, { ...defaults, query: 'is:foo' }).warnings,
    ).toEqual([{ kind: 'invalid-value', token: 'is:foo' }]);
  });

  describe('date bounds', () => {
    it('includes the first second of the day for after: and excludes it for before:', () => {
      expect(keys('after:2020-01-11')).toEqual(['M5', 'M8']);
      expect(keys('before:2020-01-11')).toEqual(['M3', 'M2', 'M1', 'M7']);
    });

    it('keeps the last second of a day inside the day', () => {
      expect(keys('after:2020-01-10 before:2020-01-11')).toEqual(['M3', 'M2']);
      expect(keys('after:2018-12-31 before:2019-01-01')).toEqual(['M7']);
    });

    it('cuts days at midnight in the given time zone', () => {
      expect(keys('after:2020-01-11', { timeZone: 'Europe/Berlin' })).toEqual([
        'M5',
        'M8',
        'M3',
      ]);
      expect(
        keys('after:2019 before:2020', { timeZone: 'Europe/Berlin' }),
      ).toEqual(['M1', 'M7']);
      expect(
        keys('before:2020-01-11', { timeZone: 'America/New_York' }),
      ).toEqual(['M8', 'M3', 'M2', 'M1', 'M7']);
    });

    it('rolls month and year over', () => {
      expect(keys('after:2020-01 before:2020-02')).toEqual(['M8', 'M3', 'M2']);
      expect(keys('after:2020-02 before:2020-03')).toEqual(['M5']);
      expect(keys('before:2019')).toEqual(['M7']);
      expect(keys('after:2019 before:2020')).toEqual(['M1']);
      expect(keys('after:2020 before:2021')).toEqual(['M5', 'M8', 'M3', 'M2']);
      expect(keys('after:2021')).toEqual([]);
      expect(keys('after:2021', { includeDeleted: true })).toEqual(['M4']);
    });

    it('takes a leap day as a day', () => {
      expect(keys('after:2020-02-29')).toEqual(['M5']);
      expect(keys('before:2020-02-29')).toEqual(['M8', 'M3', 'M2', 'M1', 'M7']);
    });

    it('matches neither bound for undated messages', () => {
      expect(keys('before:2100')).not.toContain('M6');
      expect(keys('after:1970')).not.toContain('M6');
    });
  });

  it('rejects an invalid page', () => {
    const list = buildHitList(db, defaults);
    for (const [page, message] of [
      [{ limit: 0 }, /limit must be .* got 0/],
      [{ limit: MAX_PAGE_SIZE + 1 }, /limit must be .* got 501/],
      [{ limit: 1.5 }, /limit must be .* got 1.5/],
      [{ offset: -1 }, /offset must be .* got -1/],
      [{ offset: 0.5 }, /offset must be .* got 0.5/],
    ] as const) {
      const request = { ...defaults, ...page };
      const search = () => searchMessages(db, request);
      expect(search).toThrow(RangeError);
      expect(search).toThrow(message);
      const pageOfList = () =>
        pageOfHitList(db, list, request.offset, request.limit);
      expect(pageOfList).toThrow(RangeError);
      expect(pageOfList).toThrow(message);
    }
  });

  it('pages a hit list as searchMessages pages the query', () => {
    for (const sort of [
      'newest',
      'oldest',
      'relevance',
      'sender-descending',
    ] as const) {
      for (const query of ['', 'rechnung', 'from:alice']) {
        const request = { ...defaults, query, sort, limit: 3 };
        const list = buildHitList(db, request);
        expect(list.ids.length).toBe(searchMessages(db, request).total);
        for (const offset of [0, 3, 6]) {
          expect(pageOfHitList(db, list, offset, 3)).toEqual(
            searchMessages(db, { ...request, offset }).rows,
          );
        }
      }
    }
  });

  it('serves every page of a hit list as searchMessages would', () => {
    const sorts: SearchSort[] = [
      'newest',
      'oldest',
      'relevance',
      'sender-ascending',
      'sender-descending',
      'subject-ascending',
      'subject-descending',
    ];
    const corpusQueries = [
      '',
      'rechnung',
      'rech*',
      'from:alice',
      'is:deleted',
      '-is:unread',
      'invoice -urgent',
      'meeting OR termin',
      'after:2020-01-10',
      'termin',
      '%%',
    ];
    const request: fc.Arbitrary<SearchRequest> = fc.record({
      query: fc.oneof(fc.constantFrom(...corpusQueries), queryTextArbitrary),
      sort: fc.constantFrom(...sorts),
      offset: fc.integer({ min: 0, max: 10 }),
      limit: fc.integer({ min: 1, max: 4 }),
      includeDeleted: fc.boolean(),
      withTotal: fc.constant(false),
      folderPath: fc.constantFrom(
        undefined,
        'Mail/Local Folders/Inbox',
        'Mail/Local Folders/Inbox/Archiv',
        'Mail/Nowhere',
      ),
      timeZone: fc.constantFrom('UTC', 'Pacific/Kiritimati'),
    });
    fc.assert(
      fc.property(request, (request) => {
        const list = buildHitList(db, request);
        const expected = searchMessages(db, { ...request, withTotal: true });
        expect(list.ids.length).toBe(expected.total);
        expect(list.warnings).toEqual(expected.warnings);
        expect(pageOfHitList(db, list, request.offset, request.limit)).toEqual(
          searchMessages(db, request).rows,
        );
      }),
      { numRuns: 300, seed: 20261204 },
    );
  });

  it('serves an empty page past the end and for no hits', () => {
    for (const sort of ['newest', 'relevance'] as const) {
      const all = buildHitList(db, { ...defaults, sort });
      expect(pageOfHitList(db, all, all.ids.length, 5)).toEqual([]);
      expect(pageOfHitList(db, all, all.ids.length + 100, 5)).toEqual([]);
      const none = buildHitList(db, { ...defaults, query: 'termin', sort });
      expect(none.ids.length).toBe(0);
      expect(pageOfHitList(db, none, 0, 5)).toEqual([]);
    }
  });

  it('keys a hit list by what selects and orders the hits', () => {
    expect(
      hitListKey({ ...defaults, offset: 100, limit: 7, withTotal: false }),
    ).toBe(hitListKey(defaults));
    for (const change of [
      { query: 'a' },
      { sort: 'oldest' },
      { includeDeleted: true },
      { folderPath: 'X' },
      { folderPath: '' },
      { timeZone: 'Europe/Berlin' },
    ] as const) {
      expect(hitListKey({ ...defaults, ...change })).not.toBe(
        hitListKey(defaults),
      );
    }
  });
});

describe('searchMessages paging', () => {
  it('pages are stable when dates tie or are missing', async () => {
    const db = await openTestDatabase();
    try {
      const messages = Array.from({ length: 30 }, (_, index) =>
        corpusMessage({
          from: 'a@example.com',
          to: ['b@example.com'],
          subject: `note ${index}`,
          body: `body ${index}`,
          messageId: `<n${index}@example.com>`,
          date: index < 25 ? 'Fri, 10 Jan 2020 10:00:00 +0000' : undefined,
        }),
      );
      await indexArchive(
        [
          memoryMailboxFile(
            'Inbox',
            mboxWith(SEPARATORS.tokenNoYear, ...messages),
          ),
        ],
        testDeps(db),
      );
      const ids = (offset: number, limit: number) =>
        searchMessages(db, { ...defaults, offset, limit }).rows.map(
          ({ id }) => id,
        );
      const single = searchMessages(db, { ...defaults, limit: 30 }).rows;
      const paged = [0, 7, 14, 21, 28].flatMap((offset) => ids(offset, 7));
      expect(paged).toEqual(single.map(({ id }) => id));
      expect(new Set(paged).size).toBe(30);
      expect(single.slice(25).every(({ date }) => date === null)).toBe(true);
      expect(single.slice(0, 25).every(({ date }) => date !== null)).toBe(true);
    } finally {
      db.close();
    }
  });

  it('pages are stable when relevance ranks tie', async () => {
    const db = await openTestDatabase();
    try {
      const messages = Array.from({ length: 30 }, (_, index) =>
        corpusMessage({
          from: 'a@example.com',
          to: ['b@example.com'],
          subject: 'same',
          body: 'common words',
          messageId: `<r${index}@example.com>`,
          date: index % 3 === 0 ? undefined : 'Fri, 10 Jan 2020 10:00:00 +0000',
        }),
      );
      await indexArchive(
        [memoryMailboxFile('Inbox', mbox(...messages))],
        testDeps(db),
      );
      const request = {
        ...defaults,
        query: 'common',
        sort: 'relevance',
      } as const;
      const single = searchMessages(db, { ...request, limit: 30 });
      const paged = [0, 7, 14, 21, 28].flatMap((offset) =>
        searchMessages(db, { ...request, offset, limit: 7 }).rows.map(
          ({ id }) => id,
        ),
      );
      expect(single.total).toBe(30);
      expect(paged).toEqual(single.rows.map(({ id }) => id));
      expect(new Set(paged).size).toBe(30);
    } finally {
      db.close();
    }
  });
});

describe('searchMessages on symbol-only terms', () => {
  let db: Database;

  beforeAll(async () => {
    db = await openTestDatabase();
    const message = (
      subject: string,
      body: string,
      date: string,
      id: string,
      from = 'a@example.com',
    ) =>
      corpusMessage({
        from,
        to: ['b@example.com'],
        subject,
        body,
        date,
        messageId: `<${id}@example.com>`,
      });
    await indexArchive(
      [
        memoryMailboxFile(
          'Inbox',
          mbox(
            message(
              'Price $$$ now',
              'plain',
              'Fri, 3 Jan 2020 10:00:00 +0000',
              'price',
            ),
            message(
              'Thanks :-)',
              'plain',
              'Thu, 2 Jan 2020 10:00:00 +0000',
              'thanks',
            ),
            message(
              'Plain',
              'see ### here',
              'Wed, 1 Jan 2020 10:00:00 +0000',
              'plain',
            ),
            message(
              'Payday',
              'plain',
              'Tue, 31 Dec 2019 10:00:00 +0000',
              'payday',
              'cash$$$@example.com',
            ),
          ),
        ),
      ],
      testDeps(db),
    );
  });

  afterAll(() => {
    db.close();
  });

  function subjects(query: string) {
    return searchMessages(db, { ...defaults, query }).rows.map(
      (row) => row.subject,
    );
  }

  it('finds symbols in subjects and addresses only', () => {
    expect(subjects('$$$')).toEqual(['Price $$$ now', 'Payday']);
    expect(subjects(':-)')).toEqual(['Thanks :-)']);
    expect(subjects('subject:$$$')).toEqual(['Price $$$ now']);
    expect(subjects('###')).toEqual([]);
    expect(subjects('-$$$')).toEqual(['Thanks :-)', 'Plain']);
  });
});

describe('searchMessages on CJK body text', () => {
  let db: Database;

  beforeAll(async () => {
    db = await openTestDatabase();
    const message = (subject: string, body: string, date: string, id: string) =>
      corpusMessage({
        from: 'a@example.com',
        to: ['b@example.com'],
        subject,
        body,
        date,
        messageId: `<${id}@example.com>`,
      });
    await indexArchive(
      [
        memoryMailboxFile(
          'Inbox',
          mbox(
            message(
              'Reise',
              '今日は東京都庁に行きました。新しいiPhone東京店',
              'Fri, 3 Jan 2020 10:00:00 +0000',
              'reise',
            ),
            message(
              'Other',
              'nothing here',
              'Thu, 2 Jan 2020 10:00:00 +0000',
              'other',
            ),
            message(
              'Osaka castle',
              '大阪城に行った',
              'Wed, 1 Jan 2020 10:00:00 +0000',
              'osaka-castle',
            ),
            message(
              'Osaka station',
              '大阪駅で待つ',
              'Tue, 31 Dec 2019 10:00:00 +0000',
              'osaka-station',
            ),
            message(
              'Korean',
              '한국어 공부',
              'Mon, 30 Dec 2019 10:00:00 +0000',
              'korean',
            ),
            message(
              'Kana',
              'ﾃｽﾄ ｶﾀｶﾅ',
              'Sun, 29 Dec 2019 10:00:00 +0000',
              'kana',
            ),
          ),
        ),
      ],
      testDeps(db),
    );
  });

  afterAll(() => {
    db.close();
  });

  function subjects(query: string, overrides: Partial<SearchRequest> = {}) {
    return searchMessages(db, { ...defaults, query, ...overrides }).rows.map(
      (row) => row.subject,
    );
  }

  it.each(['東京', '京都', '都庁に', '東京都庁', '行きました', 'iPhone東京'])(
    'finds %j in a body',
    (query) => {
      expect(subjects(query)).toEqual(['Reise']);
    },
  );

  it('does not find CJK characters that are not consecutive', () => {
    expect(subjects('東庁')).toEqual([]);
  });

  it('finds CJK text by prefix', () => {
    expect(subjects('東京*')).toEqual(['Reise']);
  });

  it('leaves out a negated CJK term', () => {
    expect(subjects('大阪')).toEqual(['Osaka castle', 'Osaka station']);
    expect(subjects('大阪 -大阪城')).toEqual(['Osaka station']);
  });

  it.each([
    ['한국어', 'Korean'],
    ['ｶﾀｶﾅ', 'Kana'],
  ])('finds %j as a phrase', (query, subject) => {
    expect(subjects(query)).toEqual([subject]);
  });

  it('ranks a CJK hit under relevance', () => {
    expect(subjects('東京', { sort: 'relevance' })).toEqual(['Reise']);
  });
});

describe('searchMessages sorted by sender and subject', () => {
  let db: Database;

  beforeAll(async () => {
    db = await openTestDatabase();
    const message = (from: string, subject: string, id: string) =>
      corpusMessage({
        from,
        to: ['b@example.com'],
        subject,
        body: `body ${id}`,
        messageId: `<${id}@example.com>`,
      });
    await indexArchive(
      [
        memoryMailboxFile(
          'Inbox',
          mbox(
            message('Zoë Adams <zoe@example.com>', 'Beta', 'zoe'),
            message('alice@example.com', 'alpha', 'alice-lower'),
            message('Ägidius <ag@example.com>', 'Ärger', 'agidius'),
            message('', '', 'blank'),
            message('alice@example.com', 'Alpha', 'alice-upper'),
          ),
        ),
      ],
      testDeps(db),
    );
  });

  afterAll(() => {
    db.close();
  });

  function subjects(query: string, overrides: Partial<SearchRequest> = {}) {
    return searchMessages(db, { ...defaults, query, ...overrides }).rows.map(
      (row) => row.subject,
    );
  }

  it.each([
    ['sender-ascending', ['Ärger', 'alpha', 'Alpha', 'Beta', '']],
    ['sender-descending', ['Beta', 'Alpha', 'alpha', 'Ärger', '']],
    ['subject-ascending', ['alpha', 'Alpha', 'Ärger', 'Beta', '']],
    ['subject-descending', ['Beta', 'Ärger', 'Alpha', 'alpha', '']],
  ] as const)(
    'sorts %s without case or diacritics, blanks last',
    (sort, expected) => {
      expect(subjects('', { sort })).toEqual(expected);
    },
  );

  it('pages are stable across ties', () => {
    for (const query of ['', 'body']) {
      for (const sort of [
        'sender-ascending',
        'sender-descending',
        'subject-ascending',
        'subject-descending',
      ] as const) {
        const pages = [0, 2, 4].flatMap((offset) =>
          subjects(query, { sort, limit: 2, offset }),
        );
        const all = subjects(query, { sort });
        expect(all).toHaveLength(5);
        expect(pages).toEqual(all);
      }
    }
  });
});

describe('searchMessages on an archive stored in NFD', () => {
  it('finds NFD names, subjects and addresses with NFC queries', async () => {
    const db = await openTestDatabase();
    try {
      const message = corpusMessage({
        from: 'Ju\u0308rgen Mu\u0308ller <ju\u0308rgen@example.com>',
        to: ['Zoe\u0301 <zoe@example.com>'],
        subject: 'Ma\u0308rz Rechnung',
        body: 'text',
        messageId: '<nfd@example.com>',
      });
      await indexArchive(
        [memoryMailboxFile('Inbox', mbox(message))],
        testDeps(db),
      );
      const found = (query: string) =>
        searchMessages(db, { ...defaults, query }).total;
      expect(found('from:müller')).toBe(1);
      expect(found('from:jürgen@example.com')).toBe(1);
      expect(found('to:zoé')).toBe(1);
      expect(found('subject:märz')).toBe(1);
      expect(found('müller')).toBe(1);
    } finally {
      db.close();
    }
  });
});

describe('searchMessages on a group From header', () => {
  let db: Database;

  beforeAll(async () => {
    db = await openTestDatabase();
    const message = corpusMessage({
      from: 'Team: Anna <anna@x.org>, Bert Mueller <bert@x.org>;',
      to: ['b@example.com'],
      subject: 'Hello',
      body: 'text',
      messageId: '<group@example.com>',
    });
    await indexArchive(
      [memoryMailboxFile('Inbox', mbox(message))],
      testDeps(db),
    );
  });

  afterAll(() => {
    db.close();
  });

  it.each(['mueller', 'from:mueller', 'bert@x.org', 'anna'])(
    'finds every sender with %s',
    (query) => {
      expect(searchMessages(db, { ...defaults, query }).total).toBe(1);
    },
  );

  it('lists the first sender', () => {
    const [row] = searchMessages(db, defaults).rows;
    expect([row?.fromName, row?.fromEmail]).toEqual(['Anna', 'anna@x.org']);
  });
});

describe('searchMessages on addresses that differ in case folding', () => {
  let db: Database;

  beforeAll(async () => {
    db = await openTestDatabase();
    const senders: [string, string, string[]?][] = [
      ['nfc', 'Müller <mueller@example.org>'],
      ['upper', 'MUELLER <boss@example.org>'],
      ['nfd', 'Mu\u0308ller <nfd@example.org>'],
      ['eszett', 'Strauß <strauss@example.org>'],
      ['dotted', 'İnci Yılmaz <inci@example.org>'],
      ['sigma', 'ΟΔΥΣΣΕΥΣ <odysseus@example.org>'],
      ['wildcards', 'a_b%c@example.org'],
      ['boundary', 'x@example.org', ['Anna Abc <ab@x.org>', 'Cora <cd@x.org>']],
      ['group', 'Team: Anna <anna@x.org>, Bert Mueller <bert@x.org>;'],
      ['broken', 'Mueller <broken@example.org>'],
    ];
    const messages = senders.map(([subject, from, to]) =>
      corpusMessage({
        from,
        to: to ?? ['nobody@example.net'],
        subject,
        body: 'text',
        messageId: `<${subject}@example.com>`,
      }),
    );
    await indexArchive(
      [memoryMailboxFile('Inbox', mbox(...messages))],
      testDeps(db, {
        parse: (bytes) =>
          new TextDecoder().decode(bytes).includes('Subject: broken')
            ? Promise.reject(new MessageParseError('broken on purpose'))
            : parseMessage(bytes),
      }),
    );
  });

  afterAll(() => {
    db.close();
  });

  // The message that failed to parse lists without a subject.
  const unparsed = '';
  const everything = [
    'nfc',
    'upper',
    'nfd',
    'eszett',
    'dotted',
    'sigma',
    'wildcards',
    'boundary',
    'group',
    unparsed,
  ];
  const except = (...subjects: string[]) =>
    everything.filter((subject) => !subjects.includes(subject));

  it.each([
    ['from:müller', ['nfc', 'nfd']],
    ['from:MÜLLER', ['nfc', 'nfd']],
    ['from:mueller', ['nfc', 'upper', 'group']],
    ['from:strauß', ['eszett']],
    ['from:STRAUẞ', ['eszett']],
    ['from:strauss', ['eszett']],
    ['from:İnci', ['dotted']],
    ['from:i\u0307nc', ['dotted']],
    ['from:yılmaz', ['dotted']],
    ['from:YILMAZ', []],
    ['from:ΟΔΥΣΣΕΥΣ', ['sigma']],
    ['from:οδυσσευς', ['sigma']],
    ['from:δυσσ', ['sigma']],
    ['from:υσσευσ', []],
    ['from:a_b%c', ['wildcards']],
    ['from:a_b', ['wildcards']],
    ['from:axb', []],
    ['from:a%c', []],
    ['to:cora', ['boundary']],
    ['to:"x.org cora"', []],
    ['to:ab@x.org', ['boundary']],
    ['-from:mueller', except('nfc', 'upper', 'group')],
    ['-to:cora', except('boundary')],
    ['-from:ΟΔΥΣΣΕΥΣ', except('sigma')],
  ])('finds %s in %j', (query, expected) => {
    const { rows } = searchMessages(db, {
      ...defaults,
      query,
      limit: MAX_PAGE_SIZE,
    });
    expect(rows.map(({ subject }) => subject).sort()).toEqual(
      [...expected].sort(),
    );
  });
});

/** A `from` row the message's trigram row does not hold, so only the address scan finds the message by it. */
function addSenderOutsideTrigramIndex(
  db: Database,
  subject: string,
  email: string,
) {
  db.exec({
    sql: `INSERT INTO address(message_id, role, name, email, name_folded, email_folded)
      SELECT id, 'from', '', ?, '', ? FROM message WHERE subject = ?`,
    bind: [email, email, subject],
  });
}

describe('searchMessages on a sender the trigram index does not hold', () => {
  let db: Database;
  const everything = Array.from({ length: 10 }, (_, index) => `m${index + 1}`);

  beforeAll(async () => {
    db = await openTestDatabase();
    // Ten messages put the bound at two trigram candidates; m10's trigram row holds neither value.
    const senders = [
      'Zelda <zelda@shared.org>',
      ...Array.from({ length: 8 }, (_, index) => `p${index}@shared.org`),
      'q@other.org',
    ];
    const messages = senders.map((from, index) =>
      corpusMessage({
        from,
        to: ['b@example.net'],
        subject: `m${index + 1}`,
        body: 'text',
        messageId: `<m${index + 1}@shared.org>`,
      }),
    );
    await indexArchive(
      [memoryMailboxFile('Inbox', mbox(...messages))],
      testDeps(db),
    );
    addSenderOutsideTrigramIndex(db, 'm10', 'zelda@shared.org');
  });

  afterAll(() => {
    db.close();
  });

  function subjects(query: string) {
    const request = { ...defaults, query, limit: MAX_PAGE_SIZE };
    const listed = searchMessages(db, request).rows.map((row) => row.subject);
    const hitList = pageOfHitList(
      db,
      buildHitList(db, request),
      0,
      MAX_PAGE_SIZE,
    ).map((row) => row.subject);
    expect(hitList).toEqual(listed);
    return listed.sort();
  }

  it('narrows a value below the bound, so m10 stays unfound', () => {
    expect(subjects('from:zelda')).toEqual(['m1']);
    expect(subjects('-from:zelda')).toEqual(
      everything.filter((subject) => subject !== 'm1').sort(),
    );
  });

  it('scans for a value at or above the bound, so m10 is found', () => {
    expect(subjects('from:shared')).toEqual([...everything].sort());
    expect(subjects('-from:shared')).toEqual([]);
  });
});

describe('searchMessages on a recipient in the other role', () => {
  let db: Database;

  beforeAll(async () => {
    db = await openTestDatabase();
    // Ten messages put the bound at two; mixed is the only candidate for either name, so the narrowed branch runs.
    const padding = Array.from({ length: 9 }, (_, index) =>
      corpusMessage({
        from: `p${index}@example.org`,
        to: ['b@example.net'],
        subject: `p${index}`,
        body: 'text',
        messageId: `<p${index}@example.org>`,
      }),
    );
    const mixed = corpusMessage({
      from: 'a@example.org',
      to: ['Tomasz <tomasz@x.org>'],
      cc: ['Cora <cora@x.org>'],
      subject: 'mixed',
      body: 'text',
      messageId: '<mixed@example.org>',
    });
    await indexArchive(
      [memoryMailboxFile('Inbox', mbox(mixed, ...padding))],
      testDeps(db),
    );
  });

  afterAll(() => {
    db.close();
  });

  it.each([
    ['to:tomasz', ['mixed']],
    ['cc:tomasz', []],
    ['cc:cora', ['mixed']],
    ['to:cora', []],
  ])('finds %s in %j', (query, expected) => {
    const { rows } = searchMessages(db, { ...defaults, query });
    expect(rows.map((row) => row.subject)).toEqual(expected);
  });
});

describe('searchMessages at the bound of trigram candidates', () => {
  async function indexWith(messages: number, candidates: number) {
    const db = await openTestDatabase();
    if (messages > 0) {
      const bytes = Array.from({ length: messages }, (_, index) =>
        corpusMessage({
          from: `p${index + 1}@example.org`,
          to: ['b@example.net'],
          subject: `m${index + 1}`,
          body: 'text',
          messageId: `<m${index + 1}@example.org>`,
        }),
      );
      await indexArchive(
        [memoryMailboxFile('Inbox', mbox(...bytes))],
        testDeps(db),
      );
      addSenderOutsideTrigramIndex(db, `m${messages}`, 'zelda@hidden.org');
    }
    // Trigram rows of no message set the candidate count without adding a hit.
    for (let index = 0; index < candidates; index += 1) {
      db.exec({
        sql: `INSERT INTO fts_tri(rowid, subject, sender, recipients) VALUES (?, '', 'zelda@hidden.org', '')`,
        bind: [1000 + index],
      });
    }
    return db;
  }

  it.each([
    // An empty index has no highest id; the bound must still be a number for LIMIT.
    [0, 0, []],
    [0, 1, []],
    [1, 0, []],
    [1, 1, ['m1']],
    [10, 1, []],
    [10, 2, ['m10']],
    [10, 3, ['m10']],
  ])(
    'with %i messages and %i candidates, from:zelda finds %j',
    async (messages, candidates, expected) => {
      const db = await indexWith(messages, candidates);
      try {
        const response = searchMessages(db, {
          ...defaults,
          query: 'from:zelda',
        });
        expect(response.rows.map((row) => row.subject)).toEqual(expected);
        expect(response.total).toBe(expected.length);
      } finally {
        db.close();
      }
    },
  );
});

describe('searchMessages on a body stored in NFD', () => {
  it('finds decomposed Hangul with an NFC query', async () => {
    const db = await openTestDatabase();
    try {
      const message = corpusMessage({
        from: 'a@example.com',
        to: ['b@example.com'],
        subject: 'Hello',
        body: '안녕 한글 문서'.normalize('NFD'),
        messageId: '<hangul@example.com>',
      });
      await indexArchive(
        [memoryMailboxFile('Inbox', mbox(message))],
        testDeps(db),
      );
      const query = '한글'.normalize('NFC');
      expect(searchMessages(db, { ...defaults, query }).total).toBe(1);
    } finally {
      db.close();
    }
  });
});

describe('searchMessages on non-ASCII address case', () => {
  it.each(['from:özlem', 'from:ÖZLEM', 'from:Özlem', 'to:özlem', 'cc:özlem'])(
    'finds Özlem with %s',
    async (query) => {
      const db = await openTestDatabase();
      try {
        const message = corpusMessage({
          from: 'Özlem Ünal <ozlem@example.com>',
          to: ['Özlem Ünal <ozlem.to@example.com>'],
          cc: ['Özlem Ünal <ozlem.cc@example.com>'],
          subject: 'Hallo',
          body: 'text',
          messageId: '<oz@example.com>',
        });
        await indexArchive(
          [memoryMailboxFile('Inbox', mbox(message))],
          testDeps(db),
        );
        expect(searchMessages(db, { ...defaults, query }).total).toBe(1);
      } finally {
        db.close();
      }
    },
  );
});

describe('searchMessages on non-ASCII folder case', () => {
  it.each([
    ['ÜBERSICHT', 'folder:übersicht'],
    ['Büro', 'folder:BÜRO'],
    ['BÜRO'.normalize('NFD'), 'folder:büro'],
  ])('finds folder %s with %s', async (folderPath, query) => {
    const db = await openTestDatabase();
    try {
      const message = corpusMessage({
        from: 'sender@example.com',
        to: ['rcpt@example.com'],
        subject: 'Hallo',
        body: 'text',
        messageId: '<folder@example.com>',
      });
      await indexArchive(
        [memoryMailboxFile('a.mbox', mbox(message), { folderPath })],
        testDeps(db),
      );
      expect(searchMessages(db, { ...defaults, query }).total).toBe(1);
    } finally {
      db.close();
    }
  });
});

describe('searchMessages on a query SQLite cannot run', () => {
  async function indexedDb(subject = 'x') {
    const sqlite3 = await initTestSqlite();
    const db = openPreparedDatabase(sqlite3);
    await indexArchive(
      [
        memoryMailboxFile(
          'Inbox',
          mbox(
            corpusMessage({
              from: 'a@example.com',
              to: ['b@example.com'],
              subject,
              body: 'x',
              messageId: '<x@example.com>',
            }),
          ),
        ),
      ],
      testDeps(db),
    );
    return { db, sqlite3 };
  }

  function failureOf(
    db: Database,
    query: string,
    run: (db: Database, request: SearchRequest) => unknown,
  ): unknown {
    try {
      run(db, { ...defaults, query });
    } catch (error) {
      return error;
    }
    return undefined;
  }

  it('reports a 500-term query as too complex', async () => {
    const { db } = await indexedDb();
    try {
      const query = Array.from({ length: 500 }, () => '-zz').join(' ');
      for (const run of [searchMessages, buildHitList]) {
        const failure = failureOf(db, query, run);
        expect(failure).toBeInstanceOf(QueryTooComplexError);
        expect((failure as QueryTooComplexError).cause).toMatchObject({
          name: 'SQLite3Error',
        });
      }
    } finally {
      db.close();
    }
  });

  it('rethrows other SQLite errors unchanged', async () => {
    const { db } = await indexedDb();
    try {
      db.exec('ALTER TABLE message RENAME TO message_gone');
      const failure = failureOf(db, 'x', searchMessages);
      expect(failure).not.toBeInstanceOf(QueryTooComplexError);
      expect(failure).toMatchObject({ name: 'SQLite3Error' });
    } finally {
      db.close();
    }
  });

  it('never leaks a raw error for a huge from value', async () => {
    const { db, sqlite3 } = await indexedDb();
    try {
      const warn = vi
        .spyOn(sqlite3.config, 'warn')
        .mockImplementation(() => undefined);
      expect(
        failureOf(db, `from:${'a'.repeat(60_000)}`, searchMessages),
      ).toBeInstanceOf(QueryTooComplexError);
      expect(warn).toHaveBeenCalledWith(
        'sqlite3_step() rc=',
        1,
        'SQLITE_ERROR',
        'SQL =',
        expect.stringContaining('FROM address'),
      );
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      db.close();
    }
  });

  it('never leaks a raw error for a huge symbol term', async () => {
    const term = '$'.repeat(60_000);
    const { db } = await indexedDb(term);
    try {
      const response = searchMessages(db, { ...defaults, query: term });
      expect(response.rows).toEqual([]);
      expect(response.total).toBe(0);
      expect(response.warnings).toEqual([
        { kind: 'unsearchable-term', token: term },
      ]);
    } finally {
      db.close();
    }
  });

  it('never leaks a raw error for a huge word term', async () => {
    const term = 'a'.repeat(60_000);
    const { db } = await indexedDb(term);
    try {
      const response = searchMessages(db, { ...defaults, query: term });
      expect(response.rows.map((row) => row.subject)).toEqual([term]);
      expect(response.total).toBe(1);
      expect(response.warnings).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('searchMessages on a message with an expunged copy', () => {
  let db: Database;

  beforeAll(async () => {
    db = await buildExpungedCopyIndex();
  });

  afterAll(() => {
    db.close();
  });

  function subjects(query: string, overrides: Partial<SearchRequest> = {}) {
    return searchMessages(db, { ...defaults, query, ...overrides }).rows.map(
      (row) => row.subject,
    );
  }

  it('lists a moved message only where it lives', () => {
    expect(subjects('folder:old')).toEqual([]);
    expect(subjects('', { folderPath: 'Old' })).toEqual([]);
    expect(subjects('folder:inbox')).toEqual(['Moved']);
    expect(subjects('', { folderPath: 'Inbox' })).toEqual(['Moved']);
  });

  it('lists a fully expunged message in each of its folders when deleted messages show', () => {
    expect(subjects('folder:old', { includeDeleted: true })).toEqual(['Gone']);
    expect(subjects('', { folderPath: 'Old', includeDeleted: true })).toEqual([
      'Gone',
    ]);
    expect(subjects('', { folderPath: 'Trash', includeDeleted: true })).toEqual(
      ['Gone'],
    );
    expect(subjects('', { includeDeleted: true })).toEqual(['Moved', 'Gone']);
  });

  it('keeps a moved message under a negated folder of its expunged copy', () => {
    expect(subjects('-folder:old')).toEqual(['Moved']);
    expect(subjects('-folder:old', { includeDeleted: true })).toEqual([
      'Moved',
    ]);
    expect(subjects('-folder:trash', { includeDeleted: true })).toEqual([
      'Moved',
    ]);
    expect(subjects('-folder:inbox', { includeDeleted: true })).toEqual([
      'Gone',
    ]);
  });

  it('takes flags from the live copy', () => {
    expect(subjects('is:flagged')).toEqual([]);
    expect(subjects('is:unread')).toEqual(['Moved']);
  });
});
