import { describe, expect, it } from 'vitest';
import type { ParsedAddress } from '../../../../src/core/parse/parseMessage';
import {
  copiesHeading,
  formatAddresses,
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
