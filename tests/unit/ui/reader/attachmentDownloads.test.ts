import { describe, expect, it } from 'vitest';
import { FIXTURE_MESSAGES, utf8 } from '../../../../scripts/fixtures/mboxCases';
import {
  readMessage,
  type MessageView,
  type ViewAttachment,
} from '../../../../src/core/parse/readMessage';
import { elementAt } from '../../../../src/core/indexedAccess';
import { attachmentDownloads } from '../../../../src/ui/reader/attachmentDownloads';

function part(overrides: Partial<ViewAttachment>): ViewAttachment {
  return {
    filename: null,
    mimeType: 'application/pdf',
    size: 3,
    related: false,
    content: Uint8Array.from([1, 2, 3]),
    ...overrides,
  };
}

function view(
  attachments: ViewAttachment[],
  body: Pick<MessageView, 'html' | 'text'>,
): MessageView {
  return { subject: '', addresses: [], attachments, ...body };
}

describe('attachmentDownloads', () => {
  it('lists downloadable attachments', async () => {
    const message = await readMessage(
      FIXTURE_MESSAGES.multipartAttachmentsCid(),
    );
    const downloads = attachmentDownloads(message);
    expect(downloads).toHaveLength(1);
    const download = elementAt(downloads, 0);
    expect(download).toMatchObject({ filename: 'Résumé.pdf', size: 9 });
    expect(download.blob.type).toBe('application/octet-stream');
    expect(new Uint8Array(await download.blob.arrayBuffer())).toEqual(
      utf8('%PDF-1.4\n'),
    );
  });

  it('names attachments without a filename', () => {
    const downloads = attachmentDownloads(view([part({})], { text: 'Body' }));
    expect(downloads.map(({ filename }) => filename)).toEqual(['attachment-1']);
  });

  it('numbers the fallback names within the list', () => {
    const downloads = attachmentDownloads(
      view(
        [
          part({ related: true }),
          part({}),
          part({ filename: 'a.pdf' }),
          part({}),
        ],
        { html: '<p>x</p>' },
      ),
    );
    expect(downloads.map(({ filename }) => filename)).toEqual([
      'attachment-1',
      'a.pdf',
      'attachment-3',
    ]);
  });

  it('replaces reserved characters and never cuts a long name', () => {
    const long = `${'a'.repeat(150)}.pdf`;
    const downloads = attachmentDownloads(
      view([part({ filename: 'a/b:c.pdf' }), part({ filename: long })], {
        text: 'x',
      }),
    );
    expect(downloads.map(({ filename }) => filename)).toEqual([
      'a_b_c.pdf',
      long,
    ]);
  });

  it('lists related parts too when there is no html', () => {
    const downloads = attachmentDownloads(
      view([part({ related: true, filename: 'inline.png' })], { text: 'x' }),
    );
    expect(downloads.map(({ filename }) => filename)).toEqual(['inline.png']);
  });

  it('strips bidi and control characters from filenames', () => {
    const downloads = attachmentDownloads(
      view(
        [
          part({ filename: 'invoice\u202Efdp.exe' }),
          part({ filename: 'a\u0000b\nc\u200F.pdf' }),
        ],
        { text: 'x' },
      ),
    );
    expect(downloads.map(({ filename }) => filename)).toEqual([
      'invoicefdp.exe',
      'abc.pdf',
    ]);
  });

  it('strips line separators and invisible characters from filenames', () => {
    const downloads = attachmentDownloads(
      view(
        [
          part({ filename: 'a b c.pdf' }),
          part({ filename: 'in​vo‌ice‍﻿.pdf­' }),
        ],
        { text: 'x' },
      ),
    );
    expect(downloads.map(({ filename }) => filename)).toEqual([
      'abc.pdf',
      'invoice.pdf',
    ]);
  });

  it('names attachments with a blank filename', () => {
    const downloads = attachmentDownloads(
      view([part({ filename: '' }), part({ filename: ' \u202E\t ' })], {
        text: 'x',
      }),
    );
    expect(downloads.map(({ filename }) => filename)).toEqual([
      'attachment-1',
      'attachment-2',
    ]);
  });
});
