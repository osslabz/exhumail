import { describe, expect, it } from 'vitest';
import type { ParsedAddress } from '../../../../src/core/parse/parseMessage';
import { formatAddresses } from '../../../../src/ui/reader/headerText';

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
