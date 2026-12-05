import { describe, expect, it } from 'vitest';
import { describeStorageMode } from '../../../../src/ui/storage/storageModeText.ts';

describe('describeStorageMode', () => {
  it.each([
    ['opfs-sahpool', 'Index saved in this browser'],
    ['memory', 'Index kept until this page closes'],
  ] as const)('describes %s', (mode, text) => {
    expect(describeStorageMode(mode)).toBe(text);
  });
});
