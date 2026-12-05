import { describe, expect, it } from 'vitest';
import type {
  IndexedMailbox,
  IndexReport,
} from '../../../../src/core/index/indexReport.ts';
import { indexedFolderRows } from '../../../../src/ui/archive/indexDetails.ts';

const mailbox = (
  path: string,
  folderPath: string,
  {
    messages = 0,
    issues = [],
    complete = true,
  }: Partial<Pick<IndexedMailbox, 'messages' | 'issues' | 'complete'>> = {},
): IndexedMailbox => ({
  path,
  format: 'mbox',
  size: 0,
  lastModified: 0,
  folderPath,
  messages,
  complete,
  issues,
});

const reportOf = (...mailboxes: IndexedMailbox[]): IndexReport => ({
  mailboxes,
});

describe('indexedFolderRows', () => {
  it('lists one row per folder in report order', () => {
    const report = reportOf(
      mailbox('A/x.tbb', 'A'),
      mailbox('A/MESSAGES.v1.tbb', 'A'),
      mailbox('B/y', 'B'),
    );

    const rows = indexedFolderRows(report, new Map());

    expect(rows.map(({ folderPath }) => folderPath)).toEqual(['A', 'B']);
  });

  it("takes the message count from the folder tree's counts", () => {
    const report = reportOf(
      mailbox('A/x.tbb', 'A', { messages: 200 }),
      mailbox('A/MESSAGES.v1.tbb', 'A', { messages: 100 }),
    );

    const rows = indexedFolderRows(report, new Map([['A', 292]]));

    expect(rows).toEqual([
      { folderPath: 'A', messages: 292, problems: 0, complete: true },
    ]);
  });

  it('counts 0 for a folder the counts leave out', () => {
    const rows = indexedFolderRows(reportOf(mailbox('A', 'A')), new Map());

    expect(rows.map(({ messages }) => messages)).toEqual([0]);
  });

  it('leaves the count empty until the folder counts load', () => {
    const rows = indexedFolderRows(
      reportOf(mailbox('A', 'A', { messages: 3 })),
      undefined,
    );

    expect(rows.map(({ messages }) => messages)).toEqual([undefined]);
  });

  it("sums the problems of a folder's mailboxes", () => {
    const report = reportOf(
      mailbox('A/x.tbb', 'A', { issues: [{ kind: 'parse-error', count: 2 }] }),
      mailbox('A/MESSAGES.v1.tbb', 'A', {
        issues: [
          { kind: 'parse-error', count: 1 },
          { kind: 'read-error', count: 2 },
        ],
      }),
    );

    const rows = indexedFolderRows(report, new Map());

    expect(rows.map(({ problems }) => problems)).toEqual([5]);
  });

  it('marks a folder complete only when all its mailboxes are', () => {
    const report = reportOf(
      mailbox('A/x.tbb', 'A'),
      mailbox('A/MESSAGES.v1.tbb', 'A', { complete: false }),
      mailbox('B/y', 'B'),
    );

    const rows = indexedFolderRows(report, new Map());

    expect(rows.map(({ complete }) => complete)).toEqual([false, true]);
  });
});
