import { describe, expect, it } from 'vitest';
import {
  emlFilename,
  safeFilename,
} from '../../../../src/ui/reader/safeFilename';

describe('safeFilename', () => {
  it('replaces the characters Windows refuses', () => {
    expect(safeFilename('Re: a/b\\c*?"<>|')).toBe('Re_ a_b_c______');
  });

  it('strips a right-to-left override', () => {
    expect(safeFilename('invoice\u202etxt.exe')).toBe('invoicetxt.exe');
  });

  it('composes NFD names', () => {
    expect(safeFilename('Ma\u0308rz')).toBe('M\u00e4rz');
  });

  it('collapses whitespace runs', () => {
    expect(safeFilename('a   b')).toBe('a b');
  });

  it('trims leading and trailing dots and spaces', () => {
    expect(safeFilename(' ..a.. ')).toBe('a');
    expect(safeFilename('  . . ')).toBe('');
    expect(safeFilename('\u202e\u200b')).toBe('');
  });

  it('returns an empty name for null', () => {
    expect(safeFilename(null)).toBe('');
  });
});

describe('emlFilename', () => {
  it('falls back to message.eml', () => {
    expect(emlFilename('')).toBe('message.eml');
    expect(emlFilename('  . . ')).toBe('message.eml');
  });

  it('names the file after the subject', () => {
    expect(emlFilename('Ma\u0308rz')).toBe('M\u00e4rz.eml');
    expect(emlFilename('Re: a/b')).toBe('Re_ a_b.eml');
  });

  it('caps at 100 code points', () => {
    expect(emlFilename('a'.repeat(300))).toBe(`${'a'.repeat(100)}.eml`);
  });

  it('never cuts a surrogate pair in half', () => {
    expect(emlFilename(`${'a'.repeat(99)}\u{1f600}b`)).toBe(
      `${'a'.repeat(99)}\u{1f600}.eml`,
    );
  });

  it('trims a dot or space left at the cut', () => {
    expect(emlFilename(`${'a'.repeat(99)}. b`)).toBe(`${'a'.repeat(99)}.eml`);
  });
});
