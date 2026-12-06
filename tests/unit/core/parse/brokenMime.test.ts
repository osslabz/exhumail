import { describe, expect, it } from 'vitest';
import { parseMessage } from '../../../../src/core/parse/parseMessage.ts';
import { FIXTURE_MESSAGES } from '../../../../scripts/fixtures/mboxCases';

describe('broken MIME', () => {
  it.each([
    ['mimeNoBoundary', 'mimealpha'],
    ['mimeMissingClose', 'mimebravo'],
    ['mimeBadBase64', 'mimedelta'],
    ['mimeBadQuotedPrintable', 'mimeecho'],
    ['mimeUnknownEncoding', 'mimefoxtrot'],
  ] as const)('parses %s and keeps the word %s', async (name, marker) => {
    const parsed = await parseMessage(FIXTURE_MESSAGES[name]());
    expect(parsed.bodyText).toContain(marker);
  });
});
