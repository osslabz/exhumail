import { describe, expect, it } from 'vitest';
import {
  FINGERPRINT_MAILBOX_LIMIT,
  matchesFingerprint,
  scanFingerprint,
  updateFingerprint,
} from '../../../../src/core/archive/scanFingerprint.ts';
import { detectedMailbox as mailbox, scanOf } from '../../helpers/scans.ts';

describe('scanFingerprint', () => {
  it('lists the mailboxes larger first, ties by path', () => {
    expect(
      scanFingerprint([mailbox('b', 10), mailbox('a', 10), mailbox('c', 20)]),
    ).toEqual([
      { path: 'c', size: 20 },
      { path: 'a', size: 10 },
      { path: 'b', size: 10 },
    ]);
  });

  it('keeps the 1000 largest mailboxes', () => {
    const boxes = Array.from({ length: 1001 }, (_, index) =>
      mailbox(`box-${index}`, index + 1),
    );
    const fingerprint = scanFingerprint(boxes);
    expect(fingerprint).toHaveLength(FINGERPRINT_MAILBOX_LIMIT);
    expect(fingerprint.some(({ size }) => size === 1)).toBe(false);
  });

  it('stores paths in NFC', () => {
    expect(scanFingerprint([mailbox('Ma\u0308rz', 10)])).toEqual([
      { path: 'M\u00e4rz', size: 10 },
    ]);
  });
});

describe('matchesFingerprint', () => {
  const fingerprint = scanFingerprint([
    mailbox('Inbox', 100),
    mailbox('Sent', 50),
  ]);

  it('matches the same mailboxes', () => {
    expect(
      matchesFingerprint(
        fingerprint,
        scanOf([mailbox('Sent', 50), mailbox('Inbox', 100)]),
      ),
    ).toBe(true);
  });

  it('matches mailboxes that grew and new ones', () => {
    expect(
      matchesFingerprint(
        fingerprint,
        scanOf([
          mailbox('Inbox', 120),
          mailbox('Sent', 50),
          mailbox('Projects', 10),
        ]),
      ),
    ).toBe(true);
  });

  it('does not match a mailbox that shrank', () => {
    expect(
      matchesFingerprint(
        fingerprint,
        scanOf([mailbox('Inbox', 99), mailbox('Sent', 50)]),
      ),
    ).toBe(false);
  });

  it('does not match when a mailbox is gone', () => {
    expect(
      matchesFingerprint(fingerprint, scanOf([mailbox('Inbox', 100)])),
    ).toBe(false);
  });

  it('matches a path in the other Unicode form', () => {
    expect(
      matchesFingerprint(
        scanFingerprint([mailbox('M\u00e4rz', 10)]),
        scanOf([mailbox('Ma\u0308rz', 10)]),
      ),
    ).toBe(true);
  });

  it('matches when a remembered mailbox cannot be read now', () => {
    expect(
      matchesFingerprint(fingerprint, {
        ...scanOf([mailbox('Inbox', 100)]),
        unreadablePaths: ['Sent'],
      }),
    ).toBe(true);
  });

  it('matches when a remembered mailbox lies in a directory that cannot be listed now', () => {
    const nested = scanFingerprint([
      mailbox('Inbox', 100),
      mailbox('Old/2019', 50),
    ]);

    expect(
      matchesFingerprint(nested, {
        ...scanOf([mailbox('Inbox', 100)]),
        unlistedPaths: ['Old'],
      }),
    ).toBe(true);
  });

  it('counts an unreadable mailbox named in the other Unicode form as there', () => {
    const remembered = scanFingerprint([
      mailbox('Inbox', 100),
      mailbox('M\u00e4rz', 50),
    ]);

    expect(
      matchesFingerprint(remembered, {
        ...scanOf([mailbox('Inbox', 100)]),
        unreadablePaths: ['Ma\u0308rz'],
      }),
    ).toBe(true);
  });

  it('skips a mailbox in an unlisted directory named in the other Unicode form', () => {
    const nested = scanFingerprint([
      mailbox('Inbox', 100),
      mailbox('M\u00e4rz/2019', 50),
    ]);

    expect(
      matchesFingerprint(nested, {
        ...scanOf([mailbox('Inbox', 100)]),
        unlistedPaths: ['Ma\u0308rz'],
      }),
    ).toBe(true);
  });

  it('still differs when a readable mailbox shrank beside an unreadable one', () => {
    expect(
      matchesFingerprint(fingerprint, {
        ...scanOf([mailbox('Inbox', 99)]),
        unreadablePaths: ['Sent'],
      }),
    ).toBe(false);
  });

  it('still differs when another remembered mailbox is gone', () => {
    const three = scanFingerprint([
      mailbox('Inbox', 100),
      mailbox('Sent', 50),
      mailbox('Drafts', 10),
    ]);

    expect(
      matchesFingerprint(three, {
        ...scanOf([mailbox('Inbox', 100)]),
        unreadablePaths: ['Sent'],
      }),
    ).toBe(false);
  });

  describe('with more mailboxes than the fingerprint keeps', () => {
    // box-1 is the smallest, beyond the 1000 largest; box-2 is the smallest within them.
    const boxes = Array.from(
      { length: FINGERPRINT_MAILBOX_LIMIT + 1 },
      (_, index) => mailbox(`box-${index + 1}`, (index + 1) * 10),
    );
    const many = scanFingerprint(boxes);
    const shrinking = (path: string) =>
      scanOf(
        boxes.map((box) =>
          box.path === path ? { ...box, size: box.size - 1 } : box,
        ),
      );

    it('ignores a change in a mailbox beyond the largest', () => {
      expect(matchesFingerprint(many, shrinking('box-1'))).toBe(true);
    });

    it('sees a change in a mailbox among the largest', () => {
      expect(matchesFingerprint(many, shrinking('box-2'))).toBe(false);
    });
  });

  it('matches nothing with an empty fingerprint', () => {
    expect(matchesFingerprint([], scanOf([mailbox('Inbox', 100)]))).toBe(false);
  });

  it('matches when every remembered mailbox is there but unreadable', () => {
    expect(
      matchesFingerprint(fingerprint, {
        ...scanOf([]),
        unreadablePaths: ['Inbox', 'Sent'],
      }),
    ).toBe(true);
  });

  it('matches nothing when every remembered mailbox lies in directories that cannot be listed', () => {
    const nested = scanFingerprint([
      mailbox('Old/2019', 50),
      mailbox('Older/2015', 10),
    ]);

    expect(
      matchesFingerprint(nested, {
        ...scanOf([mailbox('Inbox', 100)]),
        unlistedPaths: ['Old', 'Older'],
      }),
    ).toBe(false);
  });
});

describe('updateFingerprint', () => {
  const remembered = scanFingerprint([
    mailbox('Inbox', 100),
    mailbox('Sent', 50),
    mailbox('Old/2019', 20),
  ]);

  it('keeps a remembered mailbox that cannot be read now with its remembered size', () => {
    expect(
      updateFingerprint(remembered, {
        ...scanOf([mailbox('Inbox', 120), mailbox('Old/2019', 20)]),
        unreadablePaths: ['Sent'],
      }),
    ).toEqual([
      { path: 'Inbox', size: 120 },
      { path: 'Sent', size: 50 },
      { path: 'Old/2019', size: 20 },
    ]);
  });

  it('keeps a remembered mailbox in a directory that cannot be listed now', () => {
    expect(
      updateFingerprint(remembered, {
        ...scanOf([mailbox('Inbox', 100), mailbox('Sent', 50)]),
        unlistedPaths: ['Old'],
      }),
    ).toEqual(remembered);
  });

  it('drops a remembered mailbox that is gone', () => {
    expect(
      updateFingerprint(remembered, scanOf([mailbox('Inbox', 100)])),
    ).toEqual([{ path: 'Inbox', size: 100 }]);
  });

  it('keeps the largest mailboxes after adding the remembered ones', () => {
    const boxes = Array.from(
      { length: FINGERPRINT_MAILBOX_LIMIT },
      (_, index) => mailbox(`box-${index + 1}`, index + 1),
    );

    const updated = updateFingerprint(scanFingerprint([mailbox('Big', 5000)]), {
      ...scanOf(boxes),
      unreadablePaths: ['Big'],
    });

    expect(updated).toHaveLength(FINGERPRINT_MAILBOX_LIMIT);
    expect(updated[0]).toEqual({ path: 'Big', size: 5000 });
    expect(updated.some(({ path }) => path === 'box-1')).toBe(false);
  });
});
