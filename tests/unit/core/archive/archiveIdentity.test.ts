import { describe, expect, it } from 'vitest';
import {
  archiveSlug,
  resolveArchiveId,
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

describe('resolveArchiveId', () => {
  const record = (id: string): RememberedArchive => ({ id, rootName: 'Mail' });
  const never = () => Promise.resolve(false);
  const always = () => Promise.resolve(true);

  it('gives a new name its slug and no existing record', async () => {
    expect(await resolveArchiveId('Mail', [], never)).toEqual({ id: 'mail' });
  });

  it('keeps the id of the same folder', async () => {
    const mail = record('mail');
    expect(await resolveArchiveId('Mail', [mail], always)).toEqual({
      id: 'mail',
      existing: mail,
    });
  });

  it('gives a different folder with the same name -2, then -3', async () => {
    const mail = record('mail');
    const mail2 = record('mail-2');
    expect(await resolveArchiveId('Mail', [mail], never)).toEqual({
      id: 'mail-2',
    });
    expect(await resolveArchiveId('Mail', [mail, mail2], never)).toEqual({
      id: 'mail-3',
    });
  });

  it('reuses the suffixed id of the same folder', async () => {
    const mail = record('mail');
    const mail2 = record('mail-2');
    const result = await resolveArchiveId('Mail', [mail, mail2], (r) =>
      Promise.resolve(r === mail2),
    );
    expect(result).toEqual({ id: 'mail-2', existing: mail2 });
  });
});
