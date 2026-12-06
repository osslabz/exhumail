import { describe, expect, it } from 'vitest';
import type {
  AddressRole,
  ParsedAddress,
} from '../../../../src/core/parse/parseMessage';
import {
  copiesHeading,
  formatAddresses,
  recipientLine,
} from '../../../../src/ui/reader/headerText';

const addresses: ParsedAddress[] = [
  { role: 'from', name: 'Ada Example', email: 'ada@example.com' },
  { role: 'to', name: 'Bob Example', email: 'bob@example.com' },
  { role: 'to', name: '', email: 'dave@example.com' },
  { role: 'cc', name: '', email: 'carol@example.com' },
];

describe('formatAddresses', () => {
  it('formats addresses per role', () => {
    expect(formatAddresses(addresses, 'from')).toBe(
      'Ada Example <ada@example.com>',
    );
    expect(formatAddresses(addresses, 'cc')).toBe('carol@example.com');
  });

  it('joins several addresses with a comma', () => {
    expect(formatAddresses(addresses, 'to')).toBe(
      'Bob Example <bob@example.com>, dave@example.com',
    );
  });

  it('is empty for a role without addresses', () => {
    expect(formatAddresses(addresses, 'bcc')).toBe('');
  });
});

describe('recipientLine', () => {
  const recipients = (role: AddressRole, count: number) =>
    Array.from({ length: count }, (_, i) => ({
      role,
      name: '',
      email: `r${i + 1}@x.test`,
    }));

  it('collapses only lines longer than eight', () => {
    expect(recipientLine(recipients('to', 8), 'to', false)).toEqual({
      text: formatAddresses(recipients('to', 8), 'to'),
      total: 8,
      collapsible: false,
      expanded: false,
    });
    expect(recipientLine(recipients('to', 9), 'to', false)).toEqual({
      text: 'r1@x.test, r2@x.test, r3@x.test, r4@x.test, r5@x.test',
      total: 9,
      collapsible: true,
      expanded: false,
    });
  });

  it('shows every address of an expanded line', () => {
    const line = recipientLine(recipients('cc', 60), 'cc', true);
    expect(line.text).toBe(formatAddresses(recipients('cc', 60), 'cc'));
    expect(line.text.endsWith('r60@x.test')).toBe(true);
    expect(line.collapsible).toBe(true);
    expect(line.expanded).toBe(true);
  });

  it('reads only its own role', () => {
    const mixed = [...recipients('cc', 9), ...recipients('to', 2)];
    expect(recipientLine(mixed, 'to', false)).toEqual({
      text: 'r1@x.test, r2@x.test',
      total: 2,
      collapsible: false,
      expanded: false,
    });
    expect(recipientLine(mixed, 'cc', false)).toMatchObject({
      total: 9,
      collapsible: true,
    });
  });
});

describe('copiesHeading', () => {
  const at = (...folderPaths: string[]) =>
    folderPaths.map((folderPath) => ({ folderPath }));

  it('names the folders when every copy is in its own', () => {
    expect(copiesHeading(at('Inbox', 'Archiv'))).toBe('In 2 folders');
  });

  it('counts copies that share a folder', () => {
    expect(copiesHeading(at('Inbox', 'Inbox'))).toBe('2 copies in 1 folder');
    expect(copiesHeading(at('Inbox', 'Inbox', 'Archiv'))).toBe(
      '3 copies in 2 folders',
    );
  });
});
