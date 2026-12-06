import { describe, expect, it } from 'vitest';
import { progressCounts } from '../../../tests/acceptance/progressCounts';

describe('progressCounts', () => {
  it('keeps the counts and drops the folder path', () => {
    expect(
      progressCounts(
        '\n  Indexing Mail/Secret 2: 3 of 12 mailboxes, 1 message, 999 B of 1.2 GB\n',
      ),
    ).toBe('3 of 12 mailboxes, 1 message, 999 B of 1.2 GB');
  });

  it('reads the counts of a run that names no folder', () => {
    expect(
      progressCounts('Indexing: 0 of 1 mailbox, 0 messages, 0 B of 12.5 kB'),
    ).toBe('0 of 1 mailbox, 0 messages, 0 B of 12.5 kB');
  });

  it('keeps only the true tail when a folder name looks like counts', () => {
    expect(
      progressCounts(
        'Indexing 5 of 6 mailboxes, 2 messages, 1 B of 1 B: 0 of 3 mailboxes, 4 messages, 10 B of 3.0 MB',
      ),
    ).toBe('0 of 3 mailboxes, 4 messages, 10 B of 3.0 MB');
  });

  it('gives nothing for any other text', () => {
    expect(progressCounts('Indexing…')).toBeUndefined();
    expect(progressCounts('Indexing Inbox: almost done')).toBeUndefined();
  });
});
