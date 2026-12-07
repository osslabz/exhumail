import { describe, expect, it } from 'vitest';
import { sniffMailboxFormat } from '../../../../src/core/archive/sniff';
import { elementAt } from '../../../../src/core/indexedAccess';
import { isMboxSeparator } from '../../../../src/core/readers/mbox/separator';
import {
  mboxFile,
  simpleMessage,
  type MboxEntry,
  type MboxSeparatorDialect,
} from '../../../../scripts/fixtures/mbox';

const decoder = new TextDecoder('latin1');

function entry(overrides: Partial<MboxEntry> = {}): MboxEntry {
  return {
    dialect: 'dash-date',
    eol: 'lf',
    envelopeDate: new Date(Date.UTC(2009, 9, 1, 11, 23, 45)),
    message: simpleMessage({
      from: 'ann@example.org',
      to: 'bob@example.org',
      subject: 'Hello',
      date: new Date(Date.UTC(2009, 9, 1, 11, 23, 45)),
      messageId: '<1@example.org>',
      body: 'Line one\nLine two',
    }),
    ...overrides,
  };
}

function firstLine(bytes: Uint8Array): string {
  return elementAt(decoder.decode(bytes).split(/\r?\n/), 0);
}

describe('mboxFile', () => {
  it.each<MboxSeparatorDialect>(['dash-date', 'bare', 'token'])(
    'each dialect writes a separator line that isMboxSeparator accepts (%s)',
    (dialect) => {
      const bytes = mboxFile([entry({ dialect })]);
      expect(isMboxSeparator(firstLine(bytes))).toBe(true);
    },
  );

  it('the bare dialect writes exactly "From " before the line break', () => {
    expect(firstLine(mboxFile([entry({ dialect: 'bare' })]))).toBe('From ');
  });

  it('the token dialect uses the envelope sender, defaulting to sender@example.org', () => {
    expect(firstLine(mboxFile([entry({ dialect: 'token' })]))).toBe(
      'From sender@example.org Thu Oct  1 11:23:45 2009',
    );
    expect(
      firstLine(
        mboxFile([
          entry({ dialect: 'token', envelopeSender: 'x@example.org' }),
        ]),
      ),
    ).toBe('From x@example.org Thu Oct  1 11:23:45 2009');
  });

  it('crlf output has no bare LF and lf output has no CR', () => {
    const crlf = decoder.decode(mboxFile([entry({ eol: 'crlf' })]));
    const lf = decoder.decode(mboxFile([entry({ eol: 'lf' })]));
    expect(crlf).toContain('\r\n');
    expect(crlf.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(lf).not.toContain('\r');
  });

  it('pads a single-digit day with a space', () => {
    expect(firstLine(mboxFile([entry()]))).toBe(
      'From - Thu Oct  1 11:23:45 2009',
    );
  });

  it('ends every entry with one empty line', () => {
    const text = decoder.decode(
      mboxFile([entry(), entry({ dialect: 'bare' })]),
    );
    expect(text).toMatch(/Line two\n\nFrom \n/);
    expect(text.endsWith('Line two\n\n')).toBe(true);
  });

  it('sniffMailboxFormat recognizes the output as mbox', () => {
    expect(sniffMailboxFormat(mboxFile([entry()]))).toBe('mbox');
  });
});
