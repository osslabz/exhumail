import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { messageContent } from '../../../../src/core/parse/messageContent';
import {
  parseMessage,
  type ParsedMessage,
} from '../../../../src/core/parse/parseMessage';
import { tbbReader } from '../../../../src/core/readers/tbb/tbbReader';
import type {
  RawMessage,
  ReaderAnomaly,
} from '../../../../src/core/readers/types';

const FIXTURES_DIR = join(import.meta.dirname, '../../../../fixtures');
const TBI_COUNT_OFFSET = 12;

function files(set: string, extension: string): string[] {
  return readdirSync(join(FIXTURES_DIR, set), {
    recursive: true,
    withFileTypes: true,
  })
    .filter(
      (entry) => entry.isFile() && entry.name.toLowerCase().endsWith(extension),
    )
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

const relative = (path: string) => path.slice(FIXTURES_DIR.length + 1);

const tbbFiles = [
  ...files('thebat-mail', '.tbb'),
  ...files('thebat-cases', '.tbb'),
];
const tbiFiles = [
  ...files('thebat-mail', '.tbi'),
  ...files('thebat-cases', '.tbi'),
];

interface ReadResult {
  messages: RawMessage[];
  anomalies: ReaderAnomaly[];
}

async function readTbbFile(path: string): Promise<ReadResult> {
  const blob = new Blob([new Uint8Array(readFileSync(path))]);
  const messages: RawMessage[] = [];
  const anomalies: ReaderAnomaly[] = [];
  for await (const message of tbbReader.read(blob, {
    onAnomaly: (anomaly) => anomalies.push(anomaly),
  })) {
    messages.push(message);
  }
  return { messages, anomalies };
}

async function parseAll(path: string): Promise<ParsedMessage[]> {
  const { messages } = await readTbbFile(path);
  return Promise.all(
    messages.map((message) =>
      parseMessage(messageContent(message.bytes, 'tbb')),
    ),
  );
}

const validBase = join(
  FIXTURES_DIR,
  'thebat-cases/valid/MESSAGES.v20180429-1a2b3c4d.tbb',
);
const caseBase = (name: string) =>
  join(FIXTURES_DIR, 'thebat-cases', name, 'MESSAGES.tbb');

describe('committed The Bat! fixtures', () => {
  it('every .tbi count equals the record count of the .tbb in its directory', async () => {
    const pairs = tbiFiles.flatMap((tbi) =>
      tbbFiles
        .filter((tbb) => dirname(tbb) === dirname(tbi))
        .map((tbb) => ({ tbi, tbb })),
    );
    expect(pairs.map(({ tbi }) => relative(tbi))).toEqual([
      'thebat-mail/info@example.org/Inbox/Kunden/MESSAGES.v20180429-5e6f7a8b.tbi',
      'thebat-cases/valid/MESSAGES.v20180429-5e6f7a8b.tbi',
    ]);
    const counts: number[] = [];
    for (const { tbi, tbb } of pairs) {
      const bytes = readFileSync(tbi);
      const declared = new DataView(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength,
      ).getUint32(TBI_COUNT_OFFSET, true);
      expect((await readTbbFile(tbb)).messages, relative(tbb)).toHaveLength(
        declared,
      );
      counts.push(declared);
    }
    expect(counts).toEqual([1, 8]);
  });

  it("reads M1's thebat-mail bases without anomalies", async () => {
    const counts: Record<string, number> = {};
    for (const path of files('thebat-mail', '.tbb')) {
      const { messages, anomalies } = await readTbbFile(path);
      expect(anomalies, relative(path)).toEqual([]);
      counts[relative(path)] = messages.length;
    }
    expect(counts).toEqual({
      'thebat-mail/catch@example.org/Inbox/0C19C81E.TBB': 1,
      'thebat-mail/info@example.org/Inbox/Kunden/MESSAGES.v20180429-1a2b3c4d.tbb': 1,
      'thebat-mail/info@example.org/Inbox/MESSAGES.tbb': 2,
    });
  });

  it('parses every recovered message without throwing', async () => {
    expect(tbbFiles).toHaveLength(3 + 5 + 8);
    let total = 0;
    for (const path of tbbFiles) {
      total += (await parseAll(path)).length;
    }
    expect(total).toBe(41);
  });

  it('decodes raw 8-bit headers as windows-1252', async () => {
    const parsed = (await parseAll(validBase))[1];
    expect(parsed.subject).toBe('Grüße € “Zitat”');
    expect(parsed.from?.name).toBe('Jürgen Müller');
  });

  it('keeps >From lines of a tbb message as written', async () => {
    const parsed = (await parseAll(validBase))[7];
    expect(parsed.bodyText.split(/\r?\n/)).toEqual(
      expect.arrayContaining([
        '>From here',
        '>>From there',
        '> From quoted',
        '>Fromage',
      ]),
    );
  });

  it('lists the attachment of a tbb message', async () => {
    const parsed = (await parseAll(validBase))[2];
    expect(parsed.hasAttachment).toBe(true);
  });

  it('keeps NUL bytes in the body', async () => {
    const parsed = (await parseAll(caseBase('nul-in-message')))[0];
    expect(parsed.bodyText).toContain('ab\u0000cd');
  });

  it('reads the 0x40-header record intact', async () => {
    const parsed = (await parseAll(caseBase('record-header-0x40')))[1];
    expect(parsed.subject).toBe('Record 1');
  });
});
