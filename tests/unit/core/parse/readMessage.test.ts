import { describe, expect, it } from 'vitest';
import { MessageParseError } from '../../../../src/core/errors.ts';
import { parseMessage } from '../../../../src/core/parse/parseMessage.ts';
import { readMessage } from '../../../../src/core/parse/readMessage.ts';
import {
  FIXTURE_MESSAGES,
  messageBytes,
  plainMessage,
  utf8,
} from '../../../../scripts/fixtures/mboxCases';

describe('readMessage', () => {
  it('reads the headers parseMessage reads', async () => {
    const bytes = plainMessage({ subject: 'Quarterly report' });
    const view = await readMessage(bytes);
    const parsed = await parseMessage(bytes);
    expect(view.subject).toBe('Quarterly report');
    expect(view.date).toBe(1502702625);
    expect(view.addresses).toEqual(parsed.addresses);
    expect(view.addresses).toContainEqual({
      role: 'from',
      name: 'Alice Example',
      email: 'alice@example.org',
    });
  });

  it('leaves the date out when the message has none', async () => {
    const view = await readMessage(
      messageBytes(['From: a@example.org', 'Subject: x', '', 'body'], 'lf'),
    );
    expect(view).not.toHaveProperty('date');
  });

  it('returns an empty subject when the message has none', async () => {
    const view = await readMessage(
      messageBytes(['From: a@example.org', '', 'body'], 'lf'),
    );
    expect(view.subject).toBe('');
  });

  it('keeps html and text bodies', async () => {
    const alternative = await readMessage(
      FIXTURE_MESSAGES.multipartAlternative(),
    );
    expect(alternative.text?.trim()).toBe('plain text');
    expect(alternative.html).toContain('<p>html</p>');

    const htmlOnly = await readMessage(FIXTURE_MESSAGES.htmlOnly());
    expect(htmlOnly.text).toBeUndefined();
    expect(htmlOnly.html).toContain('<script>');
  });

  it('returns attachment content', async () => {
    const view = await readMessage(FIXTURE_MESSAGES.multipartAttachmentsCid());
    const [image, pdf] = view.attachments;
    expect(image).toMatchObject({
      contentId: '<img1@example.org>',
      related: true,
    });
    expect(image?.content).toEqual(
      Uint8Array.from(atob('iVBORw0KGgo='), (c) => c.charCodeAt(0)),
    );
    expect(pdf).toMatchObject({ filename: 'Résumé.pdf', size: 9 });
    expect(pdf?.content).toEqual(utf8('%PDF-1.4\n'));
  });

  it('does not cap the body', async () => {
    const view = await readMessage(
      plainMessage({ subject: 'long', body: ['a'.repeat(100_000)] }),
    );
    expect(view.text?.trim().length).toBe(100_000);
  });

  it('wraps postal-mime failures', async () => {
    const padding = Array.from(
      { length: 2200 },
      () => `X-Pad: ${'a'.repeat(1000)}`,
    );
    await expect(
      readMessage(messageBytes([...padding, '', 'x'], 'lf')),
    ).rejects.toBeInstanceOf(MessageParseError);
  });
});
