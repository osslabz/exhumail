import { describe, expect, it } from 'vitest';
import type { ViewAttachment } from '../../../../src/core/parse/readMessage';
import {
  cidImageUris,
  resolveCidUrl,
} from '../../../../src/ui/reader/cidImages';

function attachment(overrides: Partial<ViewAttachment>): ViewAttachment {
  return {
    filename: null,
    mimeType: 'image/png',
    size: 3,
    related: true,
    content: new Uint8Array([1, 2, 3]),
    ...overrides,
  };
}

const PIXEL = 'data:image/png;base64,AQID';

describe('cidImageUris', () => {
  it('maps content ids of images to data URIs', () => {
    const images = cidImageUris(
      [attachment({ contentId: '<pixel@example.com>' })],
      '<img src="cid:pixel@example.com">',
    );
    expect([...images]).toEqual([['pixel@example.com', PIXEL]]);
  });

  it('skips non-image parts and parts without content id', () => {
    const images = cidImageUris(
      [
        attachment({
          contentId: '<doc@example.com>',
          mimeType: 'application/pdf',
        }),
        attachment({ contentId: undefined }),
        attachment({
          contentId: '<odd@example.com>',
          mimeType: 'image/png"onerror=1',
        }),
      ],
      'cid:doc@example.com cid:odd@example.com',
    );
    expect(images.size).toBe(0);
  });

  it('encodes large content without overflowing the stack', () => {
    const content = new Uint8Array(300_000).fill(65);
    const images = cidImageUris(
      [attachment({ contentId: '<big>', content })],
      'cid:big',
    );
    expect(images.get('big')).toBe(
      `data:image/png;base64,${Buffer.from(content).toString('base64')}`,
    );
  });
});

describe('cidImageUris limits', () => {
  it('converts only content ids the html refers to', () => {
    const images = cidImageUris(
      [
        attachment({ contentId: '<used@example.com>' }),
        attachment({ contentId: '<unused@example.com>' }),
        attachment({ contentId: '<encoded@example.com>' }),
      ],
      '<img src="cid:used@example.com"><img src="cid:encoded%40example.com">',
    );
    expect([...images.keys()]).toEqual([
      'used@example.com',
      'encoded@example.com',
    ]);
  });

  it('skips parts above 10 MB', () => {
    const images = cidImageUris(
      [
        attachment({
          contentId: '<huge>',
          content: new Uint8Array(10 * 1024 * 1024 + 1),
        }),
        attachment({
          contentId: '<limit>',
          content: new Uint8Array(10 * 1024 * 1024),
        }),
      ],
      'cid:huge cid:limit',
    );
    expect([...images.keys()]).toEqual(['limit']);
  });
});

describe('resolveCidUrl', () => {
  const images = new Map([['pixel@example.com', PIXEL]]);

  it('resolves cid URLs case-insensitively by scheme and percent-decoded', () => {
    expect(resolveCidUrl('cid:pixel@example.com', images)).toBe(PIXEL);
    expect(resolveCidUrl('CID:pixel%40example.com', images)).toBe(PIXEL);
    expect(resolveCidUrl(' cid:<pixel@example.com> ', images)).toBe(PIXEL);
  });

  it('returns undefined for unknown ids, other schemes and broken escapes', () => {
    expect(resolveCidUrl('cid:other@example.com', images)).toBeUndefined();
    expect(resolveCidUrl('https://pixel@example.com', images)).toBeUndefined();
    expect(resolveCidUrl('cid:%E0%A4%A', images)).toBeUndefined();
  });
});
