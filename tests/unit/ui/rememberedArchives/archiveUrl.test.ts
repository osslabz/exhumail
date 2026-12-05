import { describe, expect, it } from 'vitest';
import {
  readArchiveParam,
  withArchiveParam,
} from '../../../../src/ui/rememberedArchives/archiveUrl.ts';

describe('archive URL param', () => {
  it('reads the archive id from the fragment', () => {
    expect(readArchiveParam(new URL('https://x.test/#archive=mail'))).toBe(
      'mail',
    );
    expect(readArchiveParam(new URL('https://x.test/'))).toBeNull();
  });

  it('ignores an archive id in the query', () => {
    expect(
      readArchiveParam(new URL('https://x.test/?archive=mail')),
    ).toBeNull();
  });

  it('drops an archive id from the query', () => {
    expect(
      withArchiveParam(new URL('https://x.test/?archive=old&a=1'), 'mail').href,
    ).toBe('https://x.test/?a=1#archive=mail');
    expect(
      withArchiveParam(new URL('https://x.test/?archive=old'), null).href,
    ).toBe('https://x.test/');
  });

  it('writes the id into the fragment and keeps the query', () => {
    const url = withArchiveParam(new URL('https://x.test/?a=1'), 'mail');
    expect(url.href).toBe('https://x.test/?a=1#archive=mail');
  });

  it('removes it with null', () => {
    const url = withArchiveParam(
      new URL('https://x.test/?a=1#archive=mail'),
      null,
    );
    expect(url.href).toBe('https://x.test/?a=1');
  });

  it('works on a file: URL', () => {
    const url = withArchiveParam(new URL('file:///tmp/index.html'), 'mail');
    expect(url.href).toBe('file:///tmp/index.html#archive=mail');
    expect(readArchiveParam(url)).toBe('mail');
  });

  it('reads no id from an in-page anchor', () => {
    expect(readArchiveParam(new URL('https://x.test/#top'))).toBeNull();
  });

  it('reads an empty id as none', () => {
    expect(readArchiveParam(new URL('https://x.test/#archive='))).toBeNull();
  });

  it('reads back an id that needs encoding', () => {
    const archiveId = 'mail & co/ä #2+1=3';
    const url = withArchiveParam(new URL('https://x.test/'), archiveId);
    expect(readArchiveParam(url)).toBe(archiveId);
    expect(readArchiveParam(new URL(url.href))).toBe(archiveId);
  });
});
