import { describe, expect, it } from 'vitest';
import { describeStartNotice } from '../../../../src/ui/start/startNotice.ts';

describe('describeStartNotice', () => {
  it('names the folder and the reason it cannot be read', () => {
    expect(
      describeStartNotice({
        kind: 'unreadable',
        rootName: 'mail',
        reason: 'NotFoundError: gone',
      }),
    ).toBe('Exhumail cannot read mail: NotFoundError: gone');
  });

  it('names an archive id that is not remembered', () => {
    expect(
      describeStartNotice({ kind: 'unknown-archive', archiveId: 'unknown' }),
    ).toBe('No remembered archive "unknown".');
  });

  it('asks for a single folder', () => {
    expect(describeStartNotice({ kind: 'not-a-single-folder' })).toBe(
      'Drop one folder. Exhumail opens the folder that holds your mail.',
    );
  });

  it('names the folder it has no permission to read', () => {
    expect(
      describeStartNotice({ kind: 'no-permission', rootName: 'mail' }),
    ).toBe('Exhumail has no permission to read mail.');
  });

  it('gives the reason the archive could not be closed', () => {
    expect(
      describeStartNotice({ kind: 'close-failed', reason: 'Error: busy' }),
    ).toBe('Exhumail could not close the archive: Error: busy');
  });

  it('says which archive was removed', () => {
    expect(
      describeStartNotice({
        kind: 'removed',
        rootName: 'März'.normalize('NFD'),
      }),
    ).toBe('Removed März from this browser.');
  });

  it('gives the reason a removal failed', () => {
    expect(
      describeStartNotice({
        kind: 'remove-failed',
        rootName: 'März'.normalize('NFD'),
        reason: 'busy',
      }),
    ).toBe('Exhumail could not remove März: busy');
  });

  it('shows folder names in NFC', () => {
    const nfd = 'München'.normalize('NFD');

    expect(describeStartNotice({ kind: 'no-permission', rootName: nfd })).toBe(
      'Exhumail has no permission to read München.',
    );
  });
});
