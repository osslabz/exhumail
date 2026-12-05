import { describe, expect, it } from 'vitest';
import { endSentence } from '../../../../src/ui/text/endSentence.ts';

describe('endSentence', () => {
  it('adds a full stop to text without an end mark', () => {
    expect(endSentence('disk full')).toBe('disk full.');
  });

  it('keeps an end mark that is already there', () => {
    expect(endSentence('disk full.')).toBe('disk full.');
    expect(endSentence('Did it move?')).toBe('Did it move?');
    expect(endSentence('It moved!')).toBe('It moved!');
  });

  it('gives a lone full stop for an empty string', () => {
    expect(endSentence('')).toBe('.');
  });
});
