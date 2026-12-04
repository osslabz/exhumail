// Independent of the app: its own copy of the detection and separator rules, so a disagreement is a finding.
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export interface OracleMailbox {
  path: string;
  format: 'mbox' | 'tbb';
  /** `null`: a tbb without exactly one .tbi in its directory. */
  messages: number | null;
}

const PROFILE_MARKER = 'prefs.js';

const SKIPPED_DIRECTORIES = new Set([
  'Cache',
  'cache2',
  'startupCache',
  'OfflineCache',
  'crashes',
  'minidumps',
  'datareporting',
  'saved-telemetry-pings',
  'extensions',
  'storage',
]);

const SNIFF_BYTES = 1024;
const LINE_PREFIX_BYTES = 256;
const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024;
const TBB_MAGIC = Buffer.from([0x20, 0x06, 0x79, 0x19]);
const TBI_COUNT_OFFSET = 12;
const TBI_EXTENSION = '.tbi';

const WEEKDAY = '(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)';
const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)';
const DATED_SEPARATOR = new RegExp(
  `^From \\S+ +${WEEKDAY} ${MONTH} +\\d{1,2} \\d{1,2}:\\d{2}(?::\\d{2})?(?: |$)`,
);

const HEADER_FIELD = /^[\x21-\x39\x3b-\x7e]+[ \t]*:/;

const withoutCr = (line: string) =>
  line.endsWith('\r') ? line.slice(0, -1) : line;

const isBareSeparator = (line: string) => withoutCr(line) === 'From ';

const isDatedSeparator = (line: string) =>
  DATED_SEPARATOR.test(withoutCr(line));

const lineStart = (bytes: Buffer, from: number, to: number): string =>
  bytes.toString('latin1', from, Math.min(to, from + LINE_PREFIX_BYTES));

export async function countMboxMessages(
  file: string,
  { chunkSize = DEFAULT_CHUNK_SIZE }: { chunkSize?: number } = {},
): Promise<number> {
  const handle = await open(file, 'r');
  try {
    const chunk = Buffer.alloc(chunkSize);
    let count = 0;
    // A bare separator counts only when a header line follows it.
    let afterBareSeparator = false;
    const countLine = (line: string) => {
      if (afterBareSeparator && HEADER_FIELD.test(line)) count++;
      afterBareSeparator = isBareSeparator(line);
      if (isDatedSeparator(line)) count++;
    };
    let carry = Buffer.alloc(0);
    for (;;) {
      const { bytesRead } = await handle.read(chunk, 0, chunkSize, null);
      if (bytesRead === 0) break;
      const bytes = Buffer.concat([carry, chunk.subarray(0, bytesRead)]);
      let start = 0;
      for (let end = bytes.indexOf(0x0a); end !== -1;) {
        countLine(lineStart(bytes, start, end));
        start = end + 1;
        end = bytes.indexOf(0x0a, start);
      }
      carry = Buffer.from(
        bytes.subarray(
          start,
          Math.min(bytes.length, start + LINE_PREFIX_BYTES),
        ),
      );
    }
    if (carry.length > 0) countLine(carry.toString('latin1'));
    return count;
  } finally {
    await handle.close();
  }
}

export function tbiMessageCount(file: string): Promise<number> {
  return readFile(file).then((bytes) => bytes.readUInt32LE(TBI_COUNT_OFFSET));
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot).toLowerCase() : '';
}

async function readHead(file: string): Promise<Buffer> {
  const handle = await open(file, 'r');
  try {
    const head = Buffer.alloc(SNIFF_BYTES);
    const { bytesRead } = await handle.read(head, 0, SNIFF_BYTES, 0);
    return head.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function sniff(head: Buffer): OracleMailbox['format'] | null {
  if (head.subarray(0, TBB_MAGIC.length).equals(TBB_MAGIC)) return 'tbb';
  const end = head.indexOf(0x0a);
  // A separator counts only when its line ends within the head.
  if (end === -1) return null;
  const line = head.toString('latin1', 0, end);
  if (isBareSeparator(line)) {
    return HEADER_FIELD.test(head.toString('latin1', end + 1)) ? 'mbox' : null;
  }
  return isDatedSeparator(line) ? 'mbox' : null;
}

interface Candidate {
  relative: string;
  absolute: string;
  size: number;
  siblings: Set<string>;
}

async function listFiles(root: string, relative = ''): Promise<Candidate[]> {
  const directory = join(root, relative);
  const entries = await readdir(directory, { withFileTypes: true });
  const siblings = new Set(entries.map((entry) => entry.name));
  const found: Candidate[] = [];
  for (const entry of entries) {
    const path = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      const skipped =
        SKIPPED_DIRECTORIES.has(entry.name) && siblings.has(PROFILE_MARKER);
      if (!skipped) {
        found.push(...(await listFiles(root, path)));
      }
    } else if (entry.isFile()) {
      const absolute = join(root, path);
      found.push({
        relative: path,
        absolute,
        size: (await stat(absolute)).size,
        siblings,
      });
    }
  }
  return found;
}

async function messagesOfTbb(candidate: Candidate): Promise<number | null> {
  const tbis = [...candidate.siblings].filter(
    (name) => extensionOf(name) === TBI_EXTENSION,
  );
  const [only] = tbis;
  if (tbis.length !== 1 || only === undefined) return null;
  return tbiMessageCount(join(dirname(candidate.absolute), only));
}

export async function countArchive(
  root: string,
  options: { chunkSize?: number } = {},
): Promise<OracleMailbox[]> {
  const mailboxes: OracleMailbox[] = [];
  for (const candidate of await listFiles(root)) {
    if (candidate.size === 0) {
      if (
        candidate.siblings.has(`${candidate.relative.split('/').pop()}.msf`)
      ) {
        mailboxes.push({
          path: candidate.relative,
          format: 'mbox',
          messages: 0,
        });
      }
      continue;
    }
    const format = sniff(await readHead(candidate.absolute));
    if (format === 'mbox') {
      mailboxes.push({
        path: candidate.relative,
        format,
        messages: await countMboxMessages(candidate.absolute, options),
      });
    } else if (format === 'tbb') {
      mailboxes.push({
        path: candidate.relative,
        format,
        messages: await messagesOfTbb(candidate),
      });
    }
  }
  return mailboxes.sort((a, b) => (a.path < b.path ? -1 : +(a.path > b.path)));
}
