import { describe, expect, it } from 'vitest';
import { describeScan } from '../../../../src/ui/archive/describeScan.ts';
import { counts } from '../../helpers/counts.ts';

describe('describeScan', () => {
  it('pluralises mailboxes and files', () => {
    expect(describeScan(counts({ mailboxes: 6, files: 19 }))).toBe(
      '6 mailboxes found, 19 files scanned.',
    );
  });

  it('uses the singular for one mailbox and one file', () => {
    expect(describeScan(counts({ mailboxes: 1, files: 1 }))).toBe(
      '1 mailbox found, 1 file scanned.',
    );
  });

  it('mentions a folder that has only an index', () => {
    expect(
      describeScan(counts({ mailboxes: 3, files: 5, indexOnlyFolders: 1 })),
    ).toBe(
      '3 mailboxes found, 5 files scanned, 1 folder skipped (index only).',
    );
  });

  it('mentions skipped folders and unreadable items', () => {
    expect(
      describeScan(
        counts({ mailboxes: 3, files: 5, indexOnlyFolders: 2, unreadable: 2 }),
      ),
    ).toBe(
      '3 mailboxes found, 5 files scanned, 2 folders skipped (index only), 2 unreadable items.',
    );
  });

  it('uses the singular for one unreadable item', () => {
    expect(describeScan(counts({ unreadable: 1 }))).toBe(
      '0 mailboxes found, 0 files scanned, 1 unreadable item.',
    );
  });
});
