import { describe, expect, it } from 'vitest';
import { elementAt } from '../../../../src/core/indexedAccess.ts';
import { contentHash } from '../../../../src/core/parse/contentHash.ts';
import { messageContent } from '../../../../src/core/parse/messageContent.ts';
import { parseMessage } from '../../../../src/core/parse/parseMessage.ts';
import {
  FIXTURE_MESSAGES,
  SEPARATORS,
  plainMessage,
  rawMboxFile,
} from '../../../../scripts/fixtures/mboxCases';
import { readAll } from '../../helpers/readAll';
import { sha256 } from '../../helpers/sha256';

const body = ['From here', 'From there', 'plain'];
const escapedBody = ['>From here', '>From there', 'plain'];

async function readOnly(bytes: Uint8Array) {
  const { messages } = await readAll(bytes);
  expect(messages).toHaveLength(1);
  return elementAt(messages, 0);
}

describe('messageContent', () => {
  it('unescapes mboxrd From lines of an mbox message', () => {
    const content = messageContent(FIXTURE_MESSAGES.escapedFrom(), 'mbox');
    expect(new TextDecoder().decode(content)).toMatch(/\nFrom here\r?\n/);
  });

  it('returns tbb bytes unchanged', () => {
    const bytes = FIXTURE_MESSAGES.escapedFrom();
    expect(messageContent(bytes, 'tbb')).toBe(bytes);
  });

  it('gives a POP-style and an IMAP-style copy of one mail the same hash and body', async () => {
    const pop = await readOnly(
      rawMboxFile([
        {
          separator: SEPARATORS.dash,
          message: plainMessage({
            subject: 's',
            eol: 'lf',
            body: escapedBody,
            extraHeaders: ['X-Mozilla-Status: 0001'],
          }),
        },
      ]),
    );
    const imap = await readOnly(
      rawMboxFile([
        {
          separator: SEPARATORS.bare,
          message: plainMessage({ subject: 's', eol: 'crlf', body }),
          eol: 'crlf',
        },
      ]),
    );
    const popContent = messageContent(pop.bytes, 'mbox');
    const imapContent = messageContent(imap.bytes, 'mbox');

    expect(await contentHash(popContent, sha256)).toBe(
      await contentHash(imapContent, sha256),
    );
    expect((await parseMessage(popContent)).bodyText.split('\n')).toEqual(
      (await parseMessage(imapContent)).bodyText.split('\n'),
    );
    expect(await contentHash(pop.bytes, sha256)).not.toBe(
      await contentHash(imap.bytes, sha256),
    );
  });

  it('reads a genuine >From line of a store that never escapes as From, the documented limit', async () => {
    const imap = await readOnly(
      rawMboxFile([
        {
          separator: SEPARATORS.bare,
          message: plainMessage({
            subject: 's',
            eol: 'crlf',
            body: ['>From Monday on I am away.'],
          }),
          eol: 'crlf',
        },
      ]),
    );
    const { bodyText } = await parseMessage(messageContent(imap.bytes, 'mbox'));
    expect(bodyText).toContain('From Monday on I am away.');
    expect(bodyText).not.toContain('>From Monday');
  });
});
