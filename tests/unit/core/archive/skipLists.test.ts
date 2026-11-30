import { describe, expect, it } from 'vitest';
import {
  isSkippedDirectory,
  isSkippedFile,
} from '../../../../src/core/archive/skipLists.ts';

describe('isSkippedFile', () => {
  it('skips listed extensions case-insensitively', () => {
    expect(isSkippedFile('Inbox.MSF')).toBe(true);
    expect(isSkippedFile('x.sqlite-journal')).toBe(true);
  });

  it('keeps dotted mailbox names', () => {
    for (const name of [
      'web.de',
      'Dr.bahr',
      'INBOX.v20160713-49736ce7',
      'MESSAGES.tbb',
      'Inbox',
    ]) {
      expect(isSkippedFile(name), name).toBe(false);
    }
  });
});

describe('isSkippedDirectory', () => {
  it('skips listed directory names exactly', () => {
    expect(isSkippedDirectory('cache2')).toBe(true);
    expect(isSkippedDirectory('Cache2')).toBe(false);
  });
});
