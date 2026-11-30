import { describe, expect, it } from 'vitest';
import { startsWithFromSpace } from '../../../../../src/core/readers/mbox/fromPrefix';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('startsWithFromSpace', () => {
  it.each(['From ', 'From - Mon', 'From x'])('accepts %j', (line) => {
    expect(startsWithFromSpace(bytes(line))).toBe(true);
  });

  it.each(['', 'From', 'Fro', 'From:', 'from ', ' From ', '>From '])(
    'rejects %j',
    (line) => {
      expect(startsWithFromSpace(bytes(line))).toBe(false);
    },
  );
});
