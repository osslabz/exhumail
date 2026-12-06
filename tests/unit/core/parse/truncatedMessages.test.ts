import { describe, expect, it } from 'vitest';
import { elementAt } from '../../../../src/core/indexedAccess';
import { messageContent } from '../../../../src/core/parse/messageContent';
import { parseMessage } from '../../../../src/core/parse/parseMessage';
import { MBOX_CASES } from '../../../../scripts/fixtures/mboxCases';
import { defined } from '../../../shared/defined';
import { readAll } from '../../helpers/readAll';

async function readCase(name: string) {
  const { messages, anomalies } = await readAll(
    defined(MBOX_CASES.get(name), `the mbox case ${name}`),
  );
  const parsed = await Promise.all(
    messages.map(({ bytes }) => parseMessage(messageContent(bytes, 'mbox'))),
  );
  return { anomalies, parsed };
}

describe('a message cut off at the end of a mailbox', () => {
  it('keeps the text and the attachment name before the cut', async () => {
    const { anomalies, parsed } = await readCase('truncated-attachment');
    expect(anomalies).toEqual([]);
    expect(parsed.map(({ subject }) => subject)).toEqual([
      'complete one',
      'cut attachment',
    ]);
    const cut = elementAt(parsed, 1);
    expect(cut.bodyText).toBe('cutalpha text before the cut');
    expect(cut.attachments.map(({ filename }) => filename)).toEqual([
      'report.pdf',
    ]);
  });

  it('keeps the headers before the cut', async () => {
    const { anomalies, parsed } = await readCase('truncated-headers');
    expect(anomalies).toEqual([]);
    expect(parsed.map(({ subject }) => subject)).toEqual([
      'complete two',
      'cut headers',
    ]);
    expect(elementAt(parsed, 1).bodyText).toBe('');
  });
});
