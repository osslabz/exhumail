import type { Database } from '@sqlite.org/sqlite-wasm';
import type { IndexerDeps } from '../../../src/core/index/indexer';
import type { IndexSource } from '../../../src/core/index/types';
import { parseMessage } from '../../../src/core/parse/parseMessage';
import { MAILBOX_READERS } from '../../../src/core/readers/registry';
import type { Eol } from '../../../scripts/fixtures/mbox';
import {
  SEPARATORS,
  messageBytes,
  rawMboxFile,
} from '../../../scripts/fixtures/mboxCases';
import { toBlob } from './readAll';
import { sha256 } from './sha256';

export interface CorpusMessageSpec {
  from: string;
  to: string[];
  cc?: string[];
  subject: string;
  /** RFC 2822 date; the header is omitted when absent. */
  date?: string;
  /** Becomes `X-Mozilla-Status`. */
  status?: string;
  body: string;
  attachment?: { filename: string; mime: string; base64: string };
  messageId?: string;
  eol?: Eol;
}

const BOUNDARY = 'corpus-boundary';
const TEXT_PART_HEADER = 'Content-Type: text/plain; charset=utf-8';

function contentLines({ body, attachment }: CorpusMessageSpec): string[] {
  if (attachment === undefined) return [TEXT_PART_HEADER, '', body];
  const { filename, mime, base64 } = attachment;
  return [
    `Content-Type: multipart/mixed; boundary="${BOUNDARY}"`,
    '',
    `--${BOUNDARY}`,
    TEXT_PART_HEADER,
    '',
    body,
    `--${BOUNDARY}`,
    `Content-Type: ${mime}; name="${filename}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${filename}"`,
    '',
    base64,
    `--${BOUNDARY}--`,
  ];
}

export function corpusMessage(spec: CorpusMessageSpec): Uint8Array {
  const lines = [
    `From: ${spec.from}`,
    `To: ${spec.to.join(', ')}`,
    ...(spec.cc === undefined ? [] : [`Cc: ${spec.cc.join(', ')}`]),
    `Subject: ${spec.subject}`,
    ...(spec.date === undefined ? [] : [`Date: ${spec.date}`]),
    ...(spec.messageId === undefined ? [] : [`Message-ID: ${spec.messageId}`]),
    ...(spec.status === undefined ? [] : [`X-Mozilla-Status: ${spec.status}`]),
    'MIME-Version: 1.0',
    ...contentLines(spec),
  ];
  return messageBytes(lines, spec.eol ?? 'crlf');
}

export function mboxWith(
  separator: string,
  ...messages: Uint8Array[]
): Uint8Array {
  return rawMboxFile(messages.map((message) => ({ separator, message })));
}

export function mbox(...messages: Uint8Array[]): Uint8Array {
  return mboxWith(SEPARATORS.dash, ...messages);
}

export function memorySource(
  path: string,
  bytes: Uint8Array,
  overrides: Partial<
    Pick<IndexSource, 'format' | 'lastModified' | 'folderPath'>
  > = {},
): IndexSource {
  return {
    path,
    format: 'mbox',
    size: bytes.length,
    lastModified: 1,
    folderPath: path,
    blob: () => Promise.resolve(toBlob(bytes)),
    ...overrides,
  };
}

export function testDeps(
  db: Database,
  overrides: Partial<IndexerDeps> = {},
): IndexerDeps {
  return {
    db,
    readers: MAILBOX_READERS,
    parse: parseMessage,
    hash: sha256,
    ...overrides,
  };
}
