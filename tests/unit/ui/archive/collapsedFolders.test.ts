import { describe, expect, it } from 'vitest';
import {
  collapsedKey,
  parseCollapsed,
} from '../../../../src/ui/archive/collapsedFolders.ts';

describe('collapsed folders', () => {
  it('keys the preference per archive', () => {
    expect(collapsedKey('abc')).not.toBe(collapsedKey('abd'));
    expect(collapsedKey('abc')).toContain('abc');
  });

  it('parses the stored collapsed folders', () => {
    expect(parseCollapsed(['a', 'b'])).toEqual(new Set(['a', 'b']));
    expect(parseCollapsed('a')).toEqual(new Set());
    expect(parseCollapsed([1])).toEqual(new Set());
    expect(parseCollapsed(null)).toEqual(new Set());
  });
});
