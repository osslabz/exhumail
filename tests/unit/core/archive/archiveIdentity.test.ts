import { describe, expect, it } from 'vitest';
import {
  archiveSlug,
  freeArchiveId,
  type RememberedArchive,
} from '../../../../src/core/archive/archiveIdentity.ts';

describe('archiveSlug', () => {
  it('lower-cases and hyphenates words', () => {
    expect(archiveSlug('Local Folders')).toBe('local-folders');
    expect(archiveSlug('z_archive theBat2')).toBe('z-archive-thebat2');
  });

  it('gives NFC and NFD forms of a name the same slug', () => {
    expect(archiveSlug('Büro')).toBe('buro');
    expect(archiveSlug('Büro')).toBe('buro');
  });

  it('turns punctuation runs into one hyphen', () => {
    expect(archiveSlug('info@example.org')).toBe('info-example-org');
  });

  it('falls back to "archive" when nothing usable is left', () => {
    expect(archiveSlug('!!!')).toBe('archive');
    expect(archiveSlug('')).toBe('archive');
    expect(archiveSlug('邮件')).toBe('archive');
  });

  it('cuts to 48 characters', () => {
    expect(archiveSlug('a'.repeat(60))).toBe('a'.repeat(48));
  });

  it('does not end on a hyphen after cutting', () => {
    expect(archiveSlug('a'.repeat(47) + ' b')).toBe('a'.repeat(47));
  });
});

describe('freeArchiveId', () => {
  const record = (id: string): RememberedArchive => ({ id, rootName: 'Mail' });

  it('gives a new name its slug', () => {
    expect(freeArchiveId('Mail', [])).toBe('mail');
  });

  it('skips used ids with -2, then -3', () => {
    expect(freeArchiveId('Mail', [record('mail')])).toBe('mail-2');
    expect(freeArchiveId('Mail', [record('mail'), record('mail-2')])).toBe(
      'mail-3',
    );
  });

  it('takes the first unused id', () => {
    expect(freeArchiveId('Mail', [record('mail-2')])).toBe('mail');
  });
});
