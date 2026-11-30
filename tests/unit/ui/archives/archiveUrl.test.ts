import { describe, expect, it } from 'vitest';
import {
  readArchiveParam,
  withArchiveParam,
} from '../../../../src/ui/archives/archiveUrl.ts';

describe('archive URL param', () => {
  it('reads the archive param', () => {
    expect(readArchiveParam(new URL('https://x.test/?archive=mail'))).toBe(
      'mail',
    );
    expect(readArchiveParam(new URL('https://x.test/'))).toBeNull();
  });

  it('sets it and keeps other params', () => {
    const url = withArchiveParam(new URL('https://x.test/?a=1'), 'mail');
    expect(url.search).toBe('?a=1&archive=mail');
  });

  it('removes it with null', () => {
    const url = withArchiveParam(
      new URL('https://x.test/?archive=mail&a=1'),
      null,
    );
    expect(url.search).toBe('?a=1');
  });

  it('works on a file: URL', () => {
    const url = withArchiveParam(new URL('file:///tmp/index.html'), 'mail');
    expect(url.href).toBe('file:///tmp/index.html?archive=mail');
    expect(readArchiveParam(url)).toBe('mail');
  });
});
