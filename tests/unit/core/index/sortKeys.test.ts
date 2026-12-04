import { expect, it } from 'vitest';
import {
  senderSortKey,
  subjectSortKey,
} from '../../../../src/core/index/sortKeys';

it('takes the trimmed name, else the address', () => {
  expect(senderSortKey('  Jürgen Müller ', 'j@example.com')).toBe(
    'jurgen muller',
  );
  expect(senderSortKey('', 'Billing@Example.com')).toBe('billing@example.com');
  expect(senderSortKey(' ', ' ')).toBeNull();
});

it('folds a subject and gives none for a blank one', () => {
  expect(subjectSortKey('Ärger'.normalize('NFD'))).toBe('arger');
  expect(subjectSortKey('ΟΔΟΣ')).toBe('οδοσ');
  expect(subjectSortKey('   ')).toBeNull();
});

it('treats text of only combining marks as blank', () => {
  expect(subjectSortKey('́̈')).toBeNull();
  expect(senderSortKey('́', 'x@example.com')).toBe('x@example.com');
});
