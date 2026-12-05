import { describe, expect, it } from 'vitest';
import { NO_ERROR_DETAILS } from '../../../../src/core/errors.ts';
import type {
  IndexedMailbox,
  IndexReport,
} from '../../../../src/core/index/indexReport.ts';
import type { IndexProgress } from '../../../../src/core/index/types.ts';
import {
  describeIssue,
  describeOpenFailure,
  describeProgress,
  describeStorageEstimate,
  describeWriteFailure,
  isIndexUnfinished,
  summarizeIssues,
} from '../../../../src/ui/archive/indexText.ts';

const progress = (
  mailboxesTotal: number,
  messages: number,
  mailbox: IndexProgress['mailbox'] = null,
): IndexProgress => ({
  mailbox,
  total: {
    mailboxesDone: 0,
    mailboxesTotal: 1,
    messages: 7,
    bytesRead: 100,
    bytesTotal: 200,
    errors: 0,
  },
  archive: {
    mailboxesDone: 1,
    mailboxesTotal,
    messages,
    bytesRead: 1_500_000,
    bytesTotal: 3_000_000,
  },
});

const readingFolder = (folderPath: string): IndexProgress['mailbox'] => ({
  path: 'Inbox',
  folderPath,
  bytesRead: 0,
  bytesTotal: 0,
  messages: 0,
  errors: 0,
});

const mailbox = (
  path: string,
  issues: IndexedMailbox['issues'],
): IndexedMailbox => ({
  path,
  format: 'mbox',
  size: 0,
  lastModified: 0,
  folderPath: path,
  messages: 0,
  complete: true,
  issues,
});

describe('describeProgress', () => {
  it('describes progress', () => {
    expect(describeProgress(progress(3, 1200))).toBe(
      'Indexing: 1 of 3 mailboxes, 1200 messages, 1.5 MB of 3.0 MB',
    );
  });

  it('uses the singular for one mailbox and one message', () => {
    expect(describeProgress(progress(1, 1))).toBe(
      'Indexing: 1 of 1 mailbox, 1 message, 1.5 MB of 3.0 MB',
    );
  });

  it('names the folder being indexed', () => {
    expect(
      describeProgress(
        progress(3, 1200, readingFolder('Mail/Local Folders/Inbox')),
      ),
    ).toBe(
      'Indexing Mail/Local Folders/Inbox: 1 of 3 mailboxes, 1200 messages, 1.5 MB of 3.0 MB',
    );
  });

  it('shows the folder name in NFC', () => {
    expect(
      describeProgress(
        progress(3, 1200, readingFolder('März'.normalize('NFD'))),
      ),
    ).toBe('Indexing März: 1 of 3 mailboxes, 1200 messages, 1.5 MB of 3.0 MB');
  });

  it('leaves the name out for a mailbox at the top of the archive', () => {
    expect(describeProgress(progress(3, 1200, readingFolder('')))).toBe(
      'Indexing: 1 of 3 mailboxes, 1200 messages, 1.5 MB of 3.0 MB',
    );
  });
});

describe('describeIssue', () => {
  const issueTexts = [
    ['parse-error', 1, '1 message could not be parsed'],
    ['parse-error', 2, '2 messages could not be parsed'],
    ['read-error', 1, '1 mailbox could not be read'],
    ['read-error', 2, '2 mailboxes could not be read'],
    [
      'anomaly:missing-leading-separator',
      1,
      '1 mailbox had text before the first message, which was skipped',
    ],
    [
      'anomaly:missing-leading-separator',
      2,
      '2 mailboxes had text before the first message, which was skipped',
    ],
    [
      'anomaly:bad-file-header-length',
      1,
      '1 mailbox had a damaged file header, which was skipped',
    ],
    [
      'anomaly:bad-file-header-length',
      2,
      '2 mailboxes had a damaged file header, which was skipped',
    ],
    [
      'anomaly:truncated-file-header',
      1,
      '1 mailbox ended inside its file header and held no messages',
    ],
    [
      'anomaly:truncated-file-header',
      2,
      '2 mailboxes ended inside their file header and held no messages',
    ],
    [
      'anomaly:bad-record-magic',
      1,
      '1 damaged region skipped where a message should start',
    ],
    [
      'anomaly:bad-record-magic',
      2,
      '2 damaged regions skipped where a message should start',
    ],
    [
      'anomaly:bad-record-header-length',
      1,
      '1 damaged region skipped where a message header was broken',
    ],
    [
      'anomaly:bad-record-header-length',
      2,
      '2 damaged regions skipped where a message header was broken',
    ],
    [
      'anomaly:bad-record-length',
      1,
      '1 damaged region skipped where a message had the wrong length',
    ],
    [
      'anomaly:bad-record-length',
      2,
      '2 damaged regions skipped where a message had the wrong length',
    ],
    [
      'anomaly:record-exceeds-file',
      1,
      '1 damaged region skipped where a mailbox ended early',
    ],
    [
      'anomaly:record-exceeds-file',
      2,
      '2 damaged regions skipped where a mailbox ended early',
    ],
  ] as const;

  it.each(issueTexts)('describes %s x %i', (kind, count, text) => {
    expect(describeIssue(kind, count)).toBe(text);
  });

  it('names no reader code', () => {
    for (const [kind] of issueTexts) {
      const text = describeIssue(kind, 2);
      expect(text).not.toMatch(/[a-z]+-[a-z]+/);
      expect(text).not.toMatch(/\(/);
    }
  });
});

describe('summarizeIssues', () => {
  it('sums issues over sources', () => {
    const report: IndexReport = {
      mailboxes: [
        mailbox('a', [{ kind: 'parse-error', count: 1 }]),
        mailbox('b', [{ kind: 'parse-error', count: 2 }]),
      ],
    };

    expect(summarizeIssues(report)).toEqual([
      { kind: 'parse-error', count: 3 },
    ]);
  });

  it('sorts by kind', () => {
    const report: IndexReport = {
      mailboxes: [
        mailbox('a', [{ kind: 'read-error', count: 1 }]),
        mailbox('b', [{ kind: 'anomaly:bad-record-magic', count: 1 }]),
        mailbox('c', [{ kind: 'parse-error', count: 1 }]),
      ],
    };

    expect(summarizeIssues(report).map(({ kind }) => kind)).toEqual([
      'anomaly:bad-record-magic',
      'parse-error',
      'read-error',
    ]);
  });

  it('is empty without issues', () => {
    expect(summarizeIssues({ mailboxes: [mailbox('a', [])] })).toEqual([]);
  });
});

describe('isIndexUnfinished', () => {
  const mailbox = (complete: boolean) => ({
    path: 'Inbox',
    format: 'mbox' as const,
    size: 1,
    lastModified: 0,
    folderPath: 'Inbox',
    messages: 1,
    complete,
    issues: [],
  });

  it('holds for an index without sources', () => {
    expect(isIndexUnfinished({ mailboxes: [] })).toBe(true);
  });

  it('holds when any source is incomplete', () => {
    expect(
      isIndexUnfinished({ mailboxes: [mailbox(true), mailbox(false)] }),
    ).toBe(true);
  });

  it('does not hold when every source is complete', () => {
    expect(isIndexUnfinished({ mailboxes: [mailbox(true)] })).toBe(false);
  });
});

describe('describeStorageEstimate', () => {
  const estimate = { usage: 1_200_000, quota: 10_000_000_000 };

  it('describes the storage estimate', () => {
    expect(describeStorageEstimate(estimate, true)).toBe(
      'Storage: 1.2 MB of 10.0 GB used (persistent)',
    );
  });

  it('leaves out the persistent mark when storage may be evicted', () => {
    expect(describeStorageEstimate(estimate, false)).toBe(
      'Storage: 1.2 MB of 10.0 GB used',
    );
  });
});

describe('describeOpenFailure', () => {
  it('says what to do after the reason', () => {
    expect(describeOpenFailure('Error: disk I/O error')).toBe(
      'The index could not be opened: Error: disk I/O error. Close the archive and open it again.',
    );
  });

  it('keeps a single full stop after a reason that ends with one', () => {
    expect(
      describeOpenFailure('NotFoundError: The object can not be found here.'),
    ).toBe(
      'The index could not be opened: NotFoundError: The object can not be found here. Close the archive and open it again.',
    );
  });

  it('adds no full stop after a reason that ends with a question mark', () => {
    expect(describeOpenFailure('Is the disk full?')).toBe(
      'The index could not be opened: Is the disk full? Close the archive and open it again.',
    );
  });
});

describe('describeWriteFailure', () => {
  it('says what to do after the reason', () => {
    expect(describeWriteFailure('database or disk is full')).toBe(
      'The index could not be saved: database or disk is full. Free some disk space, then resume indexing.',
    );
  });

  it('keeps a single full stop after a reason that ends with one', () => {
    expect(describeWriteFailure(NO_ERROR_DETAILS)).toBe(
      'The index could not be saved: No details were given. Free some disk space, then resume indexing.',
    );
  });

  it('adds no full stop after a reason that ends with a question mark', () => {
    expect(describeWriteFailure('Is the disk full?')).toBe(
      'The index could not be saved: Is the disk full? Free some disk space, then resume indexing.',
    );
  });
});
