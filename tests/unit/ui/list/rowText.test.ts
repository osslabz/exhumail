import { describe, expect, it } from 'vitest';
import {
  describeMessageCount,
  fromLabel,
  rowStatus,
  senderLabel,
  subjectLabel,
} from '../../../../src/ui/list/rowText.ts';

describe('row text', () => {
  it('labels a row without subject, sender or date', () => {
    expect(subjectLabel('  ')).toBe('(no subject)');
    expect(subjectLabel('')).toBe('(no subject)');
    expect(subjectLabel('  Hello ')).toBe('Hello');
    expect(senderLabel({ fromName: '', fromEmail: '' })).toBe(
      '(unknown sender)',
    );
    expect(senderLabel({ fromName: '', fromEmail: 'a@example.com' })).toBe(
      'a@example.com',
    );
    expect(senderLabel({ fromName: 'Ann', fromEmail: 'a@example.com' })).toBe(
      'Ann',
    );
  });

  it('treats a whitespace-only name like a missing one', () => {
    expect(senderLabel({ fromName: '  ', fromEmail: 'a@example.com' })).toBe(
      'a@example.com',
    );
    expect(senderLabel({ fromName: ' ', fromEmail: ' ' })).toBe(
      '(unknown sender)',
    );
    expect(senderLabel({ fromName: ' Ann ', fromEmail: '' })).toBe('Ann');
  });

  it('labels a blank sender text', () => {
    expect(fromLabel('  ')).toBe('(unknown sender)');
    expect(fromLabel('Ada')).toBe('Ada');
  });

  it('describes the message count', () => {
    expect(describeMessageCount(0)).toBe('No messages');
    expect(describeMessageCount(1)).toBe('1 message');
    expect(describeMessageCount(1204)).toBe('1204 messages');
  });

  it.each([
    { isUnread: false, isDeleted: false, status: '' },
    { isUnread: true, isDeleted: false, status: 'Unread' },
    { isUnread: false, isDeleted: true, status: 'Deleted' },
    { isUnread: true, isDeleted: true, status: 'Unread, deleted' },
  ])(
    'names unread $isUnread, deleted $isDeleted as "$status"',
    ({ isUnread, isDeleted, status }) => {
      expect(rowStatus({ isUnread, isDeleted })).toBe(status);
    },
  );
});
