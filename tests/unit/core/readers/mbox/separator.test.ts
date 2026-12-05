import { describe, expect, it, vi } from 'vitest';
import {
  isBareMboxSeparatorBytes,
  isHeaderFieldBytes,
  isMboxSeparator,
  isMboxSeparatorBytes,
  mboxSeparatorDate,
  startsWithFromSpace,
} from '../../../../../src/core/readers/mbox/separator';
import { SEPARATORS, utf8 } from '../../../../../scripts/fixtures/mboxCases';

describe('isMboxSeparator', () => {
  it('accepts the bare IMAP offline form', () => {
    expect(isMboxSeparator('From ')).toBe(true);
  });

  it('accepts the Mozilla dash-date form', () => {
    expect(isMboxSeparator('From - Mon Aug 14 11:23:45 2017')).toBe(true);
  });

  it('accepts a space-padded day', () => {
    expect(isMboxSeparator('From - Thu Oct  1 11:23:45 2009')).toBe(true);
  });

  it('accepts a sender token', () => {
    expect(isMboxSeparator('From MAILER-DAEMON Fri Jul  8 12:08:34 2011')).toBe(
      true,
    );
    expect(
      isMboxSeparator('From someone@example.org Sat Jan  3 01:05:34 1998'),
    ).toBe(true);
  });

  it('accepts a missing year', () => {
    expect(isMboxSeparator('From - Mon Aug 14 11:23:45')).toBe(true);
  });

  it('accepts a time without seconds', () => {
    expect(isMboxSeparator('From sender Mon Aug 14 11:23 2017')).toBe(true);
    expect(isMboxSeparator('From sender Mon Aug 14 11:23')).toBe(true);
  });

  it('accepts a single-digit day with single spaces', () => {
    expect(isMboxSeparator('From - Mon Aug 4 11:23:45 2017')).toBe(true);
  });

  it('accepts a numeric zone before the year', () => {
    expect(
      isMboxSeparator('From x@example.com Tue Mar 12 09:00:00 +0100 2002'),
    ).toBe(true);
  });

  it('accepts any text after the time, a known rare false positive', () => {
    expect(isMboxSeparator('From - Mon Aug 14 11:23:45 and then some')).toBe(
      true,
    );
  });

  it('rejects body lines', () => {
    for (const line of [
      'From the desk of Ann',
      'From the start',
      'From: someone@example.org',
      'From  ',
      'From - yesterday',
      'Fromage',
      '>From - Mon Aug 14 11:23:45 2017',
      'From - Mon Aug 14 2017',
      'From',
      'From  x',
      'From -',
      'From - ',
      'From - Mon Aug 14',
      'From - Xyz Aug 14 11:23:45 2017',
      'From - Mon Foo 14 11:23:45 2017',
      ' From ',
      'from - Mon Aug 14 11:23:45 2017',
      '',
    ]) {
      expect(isMboxSeparator(line), line).toBe(false);
    }
  });
});

describe('isMboxSeparatorBytes', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);

  it('applies the same rules to raw bytes', () => {
    expect(isMboxSeparatorBytes(bytes('From - Mon Aug 14 11:23:45 2017'))).toBe(
      true,
    );
    expect(isMboxSeparatorBytes(bytes('From sender Mon Aug 14 11:23'))).toBe(
      true,
    );
    expect(isMboxSeparatorBytes(bytes('From the start'))).toBe(false);
    expect(isMboxSeparatorBytes(new Uint8Array())).toBe(false);
  });

  it('tolerates non-ASCII bytes in the sender token', () => {
    const line = Uint8Array.from([
      ...bytes('From '),
      0xe9,
      ...bytes(' Mon Aug 14 11:23:45 2017'),
    ]);
    expect(isMboxSeparatorBytes(line)).toBe(true);
  });

  it('accepts a line that still ends in LF', () => {
    expect(
      isMboxSeparatorBytes(bytes('From - Mon Aug 14 11:23:45 2017\n')),
    ).toBe(true);
    expect(isMboxSeparatorBytes(bytes('From \n'))).toBe(true);
  });

  it('accepts a line that still ends in CRLF', () => {
    expect(
      isMboxSeparatorBytes(bytes('From - Mon Aug 14 11:23:45 2017\r\n')),
    ).toBe(true);
    expect(isMboxSeparatorBytes(bytes('From \r\n'))).toBe(true);
  });

  it('still rejects a non-separator line that ends in a line break', () => {
    expect(isMboxSeparatorBytes(bytes('From the start\r\n'))).toBe(false);
    expect(isMboxSeparatorBytes(bytes('\r\n'))).toBe(false);
  });

  it.each(['', 'From', 'Fro', 'from ', ' From ', '>From '])(
    'rejects %j for lacking the From prefix',
    (line) => {
      expect(isMboxSeparatorBytes(bytes(line))).toBe(false);
    },
  );

  it('rejects a line without the From prefix before building a string', () => {
    const fromCharCode = vi.spyOn(String, 'fromCharCode');
    try {
      expect(isMboxSeparatorBytes(bytes('Subject: hello\r\n'))).toBe(false);
      expect(isMboxSeparatorBytes(bytes('From:\n'))).toBe(false);
      expect(isMboxSeparatorBytes(bytes('>From x\n'))).toBe(false);
      expect(fromCharCode).not.toHaveBeenCalled();
    } finally {
      fromCharCode.mockRestore();
    }
  });
});

describe('startsWithFromSpace', () => {
  it('finds From and a space at the start', () => {
    expect(startsWithFromSpace(utf8('From x'))).toBe(true);
    expect(startsWithFromSpace(utf8('From'))).toBe(false);
    expect(startsWithFromSpace(utf8('from x'))).toBe(false);
  });

  it('finds From and a space at an offset', () => {
    expect(startsWithFromSpace(utf8('>>From x'), 2)).toBe(true);
    expect(startsWithFromSpace(utf8('>>From x'), 1)).toBe(false);
  });

  it('rejects an offset whose five bytes run past the end', () => {
    expect(startsWithFromSpace(utf8('>From'), 1)).toBe(false);
    expect(startsWithFromSpace(utf8('From '), 5)).toBe(false);
  });
});

describe('isBareMboxSeparatorBytes', () => {
  it.each(['From \n', 'From \r\n'])('accepts %j', (line) => {
    expect(isBareMboxSeparatorBytes(utf8(line))).toBe(true);
  });

  it.each(['From - Mon Aug 14 11:23:45 2017\n', 'From  \n', 'From x\n'])(
    'rejects %j',
    (line) => {
      expect(isBareMboxSeparatorBytes(utf8(line))).toBe(false);
    },
  );
});

describe('isHeaderFieldBytes', () => {
  it.each([
    'Received: from x',
    'X-Mozilla-Status: 0001',
    'Subject : x',
    'From: a@example.org',
  ])('accepts %j', (line) => {
    expect(isHeaderFieldBytes(utf8(line))).toBe(true);
  });

  it.each([
    '',
    '\r\n',
    ' folded: x',
    ': x',
    'From ',
    'From me: to you',
    'hello world',
  ])('rejects %j', (line) => {
    expect(isHeaderFieldBytes(utf8(line))).toBe(false);
  });
});

describe('mboxSeparatorDate', () => {
  it.each([
    [SEPARATORS.dash, '\n', 1502709825],
    [SEPARATORS.dash, '\r\n', 1502709825],
    [SEPARATORS.dashPaddedDay, '\n', 1443690300],
    [SEPARATORS.token, '\n', 1310126914],
    [SEPARATORS.tokenNoSeconds, '\n', 1502709780],
    [SEPARATORS.tokenNoYear, '\n', undefined],
    [SEPARATORS.bare, '\n', undefined],
  ])('reads %j ending in %j as %s', (line, lineBreak, expected) => {
    expect(mboxSeparatorDate(utf8(line + lineBreak))).toBe(expected);
  });
});
