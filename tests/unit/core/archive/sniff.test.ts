import { describe, expect, it } from 'vitest';
import { sniffMailboxFormat } from '../../../../src/core/archive/sniff';
import { TBB_FILE_MAGIC } from '../../../../src/core/readers/tbb/magic';

const encode = (text: string) => new TextEncoder().encode(text);

describe('sniffMailboxFormat', () => {
  it('detects mbox from a dash-date first line with CRLF', () => {
    expect(
      sniffMailboxFormat(
        encode('From - Mon Aug 14 11:23:45 2017\r\nFrom: a@example.org\r\n'),
      ),
    ).toBe('mbox');
  });

  it('detects mbox from a bare From line with LF', () => {
    expect(sniffMailboxFormat(encode('From \nFrom: a@example.org\n'))).toBe(
      'mbox',
    );
  });

  it('detects mbox from a bare From line with CRLF', () => {
    expect(sniffMailboxFormat(encode('From \r\nFrom: a@example.org\r\n'))).toBe(
      'mbox',
    );
  });

  it('does not detect mbox from a bare From line before a body line', () => {
    expect(sniffMailboxFormat(encode('From \nhello\n'))).toBe(null);
    expect(sniffMailboxFormat(encode('From \n'))).toBe(null);
  });

  it('detects mbox from a bare From line before a header cut by the head', () => {
    expect(sniffMailboxFormat(encode('From \nA: 1'))).toBe('mbox');
  });

  it('detects a The Bat! base by its file magic', () => {
    const head = new Uint8Array(TBB_FILE_MAGIC.length + 100);
    head.set(TBB_FILE_MAGIC);
    expect(sniffMailboxFormat(head)).toBe('tbb');
  });

  it('returns null for a Mork summary', () => {
    expect(
      sniffMailboxFormat(encode('// <!-- <mdb:mork:z v="1.4"/> -->\n')),
    ).toBe(null);
  });

  it('returns null for a body-like From line', () => {
    expect(sniffMailboxFormat(encode('From the desk of Ann\n'))).toBe(null);
  });

  it('returns null when no line break falls within the head', () => {
    expect(sniffMailboxFormat(encode('From - Mon Aug 14 11:23:45 2017'))).toBe(
      null,
    );
  });

  it('returns null for an empty head and for a truncated magic', () => {
    expect(sniffMailboxFormat(new Uint8Array())).toBe(null);
    expect(sniffMailboxFormat(TBB_FILE_MAGIC.slice(0, 4))).toBe(null);
  });
});
