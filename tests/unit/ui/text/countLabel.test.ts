import { describe, expect, it } from 'vitest';
import { countLabel } from '../../../../src/ui/text/countLabel.ts';

describe('countLabel', () => {
  it('picks the singular for one only', () => {
    expect(countLabel(0, 'mailbox', 'mailboxes')).toBe('0 mailboxes');
    expect(countLabel(1, 'mailbox', 'mailboxes')).toBe('1 mailbox');
    expect(countLabel(2, 'mailbox', 'mailboxes')).toBe('2 mailboxes');
  });
});
