import { describe, expect, it } from 'vitest';
import { unescapeMboxrdFrom } from '../../../../../src/core/readers/mbox/unescapeFrom.ts';
import { utf8 } from '../../../../../scripts/fixtures/mboxCases';

const decoder = new TextDecoder();

describe('unescapeMboxrdFrom', () => {
  it('strips one > from >From at line starts', () => {
    const result = unescapeMboxrdFrom(utf8('>From a\n>>From b\r\n>From c'));
    expect(decoder.decode(result)).toBe('From a\n>From b\r\nFrom c');
  });

  it('leaves other lines alone', () => {
    const bytes = utf8('> From x\n>Fromage\nx >From y\n');
    expect(unescapeMboxrdFrom(bytes)).toBe(bytes);
  });
});
