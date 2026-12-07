// Independent of the app: its own detection, separator, folder and identity rules, so a disagreement is a finding.
import { createHash } from 'node:crypto';
import { open, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

export interface OracleMessage {
  /** Equal for every copy of a message, whatever folder or format holds it. */
  identity: string;
  deleted: boolean;
}

export interface OracleMailbox {
  path: string;
  format: 'mbox' | 'tbb';
  folderPath: string;
  /** `null`: a The Bat! base whose records the oracle cannot follow. */
  messages: OracleMessage[] | null;
}

export interface OracleFolder {
  folderPath: string;
  /** `null`: a message the oracle could not read may change the count. */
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

const SUBFOLDER_DIRECTORY_SUFFIX = '.sbd';

const SNIFF_BYTES = 1024;
const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024;
const TBB_FILE_HEADER_LENGTH = 0x0c08;
// The signature, then the file header length, little-endian.
const TBB_MAGIC = Buffer.from([0x20, 0x06, 0x79, 0x19, 0x08, 0x0c]);
const TBB_RECORD_MAGIC = Buffer.from([0x21, 0x09, 0x70, 0x19]);
const TBB_HEADER_LENGTH_OFFSET = 4;
const TBB_STATUS_OFFSET = 20;
const TBB_MESSAGE_LENGTH_OFFSET = 36;
const TBB_MIN_RECORD_HEADER_LENGTH = 40;
const TBB_STATUS_DELETED = 0x0001;
const MOZILLA_STATUS_DELETED = 0x0008;

const WEEKDAY = '(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)';
const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)';
const DATED_SEPARATOR = new RegExp(
  `^From \\S+ +${WEEKDAY} ${MONTH} +\\d{1,2} \\d{1,2}:\\d{2}(?::\\d{2})?(?: |$)`,
);

const HEADER_FIELD = /^[\x21-\x39\x3b-\x7e]+[ \t]*:/;
const ESCAPED_FROM = /^>+From /;
// dotAll, so the value takes every CR before the LF and `trim()` drops them, as the app does.
const MOZILLA_STATUS = /^x-mozilla-status:(.*)$/is;
const STATUS_HEX = /^[0-9a-f]{1,8}$/i;

const BOOKKEEPING_FIELDS = new Set([
  'status',
  'x-status',
  'x-keywords',
  'x-uid',
  'x-uidl',
  'x-account-key',
]);
const BOOKKEEPING_FIELD_PREFIX = 'x-mozilla-';

const withoutCr = (line: string) =>
  line.endsWith('\r') ? line.slice(0, -1) : line;

const isBareSeparator = (line: string) => withoutCr(line) === 'From ';

const isDatedSeparator = (line: string) =>
  DATED_SEPARATOR.test(withoutCr(line));

const startsBlank = (line: string) => line[0] === ' ' || line[0] === '\t';

function isBookkeepingField(line: string): boolean {
  const colon = line.indexOf(':');
  if (colon === -1) return false;
  const name = line
    .slice(0, colon)
    .replace(/[ \t]+$/, '')
    .toLowerCase();
  return (
    BOOKKEEPING_FIELDS.has(name) || name.startsWith(BOOKKEEPING_FIELD_PREFIX)
  );
}

/** `lines` are latin1 without their LF. Copies differ only in bookkeeping headers, line ends and trailing blanks. */
function identityOf(lines: readonly string[]): string {
  const kept: string[] = [];
  let inHeaders = true;
  let droppingField = false;
  for (const raw of lines) {
    const line = withoutCr(raw);
    if (inHeaders) {
      if (line === '') inHeaders = false;
      else if (!startsBlank(line)) droppingField = isBookkeepingField(line);
    }
    if (inHeaders && droppingField) continue;
    kept.push(line.replace(/[ \t]+$/, ''));
  }
  const text = kept.join('\n').replace(/[ \t\r\n]+$/, '');
  return createHash('sha256').update(text, 'latin1').digest('hex');
}

function isDeletedByMozillaStatus(lines: readonly string[]): boolean {
  for (const line of lines) {
    if (withoutCr(line) === '') return false;
    const value = MOZILLA_STATUS.exec(line)?.[1]?.trim();
    if (value !== undefined) {
      return (
        STATUS_HEX.test(value) &&
        (Number.parseInt(value, 16) & MOZILLA_STATUS_DELETED) !== 0
      );
    }
  }
  return false;
}

/** Splits mbox lines into messages; a bare separator starts one only when a header line follows it. */
class MboxSplitter {
  readonly messages: OracleMessage[] = [];
  private lines: string[] | undefined;
  private heldBareSeparator: string | undefined;

  line(line: string): void {
    if (this.heldBareSeparator !== undefined) {
      if (HEADER_FIELD.test(line)) this.startMessage();
      else this.lines?.push(this.heldBareSeparator);
      this.heldBareSeparator = undefined;
    }
    if (isBareSeparator(line)) this.heldBareSeparator = line;
    else if (isDatedSeparator(line)) this.startMessage();
    else this.lines?.push(line);
  }

  finish(): OracleMessage[] {
    if (this.heldBareSeparator !== undefined) {
      this.lines?.push(this.heldBareSeparator);
    }
    this.startMessage();
    return this.messages;
  }

  private startMessage(): void {
    if (this.lines !== undefined) {
      this.messages.push({
        identity: identityOf(
          this.lines.map((line) =>
            ESCAPED_FROM.test(line) ? line.slice(1) : line,
          ),
        ),
        deleted: isDeletedByMozillaStatus(this.lines),
      });
    }
    this.lines = [];
  }
}

export async function readMboxMessages(
  file: string,
  { chunkSize = DEFAULT_CHUNK_SIZE }: { chunkSize?: number } = {},
): Promise<OracleMessage[]> {
  const handle = await open(file, 'r');
  try {
    const splitter = new MboxSplitter();
    const chunk = Buffer.alloc(chunkSize);
    let carry = '';
    for (;;) {
      const { bytesRead } = await handle.read(chunk, 0, chunkSize, null);
      if (bytesRead === 0) break;
      const lines = (carry + chunk.toString('latin1', 0, bytesRead)).split(
        '\n',
      );
      carry = lines.pop() ?? '';
      for (const line of lines) splitter.line(line);
    }
    if (carry.length > 0) splitter.line(carry);
    return splitter.finish();
  } finally {
    await handle.close();
  }
}

// Any record that does not end where the next one starts, or at the end of the file, leaves the base without a count.
async function readTbbMessages(
  file: string,
  size: number,
): Promise<OracleMessage[] | null> {
  if (size < TBB_FILE_HEADER_LENGTH) return null;
  const handle = await open(file, 'r');
  try {
    const bytesAt = async (position: number, length: number) => {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, position);
      return buffer.subarray(0, bytesRead);
    };
    const messages: OracleMessage[] = [];
    let offset = TBB_FILE_HEADER_LENGTH;
    while (offset < size) {
      const header = await bytesAt(offset, TBB_MIN_RECORD_HEADER_LENGTH);
      if (
        header.length < TBB_MIN_RECORD_HEADER_LENGTH ||
        !header.subarray(0, TBB_RECORD_MAGIC.length).equals(TBB_RECORD_MAGIC)
      ) {
        return null;
      }
      const headerLength = header.readUInt16LE(TBB_HEADER_LENGTH_OFFSET);
      const length = header.readUInt32LE(TBB_MESSAGE_LENGTH_OFFSET);
      const end = offset + headerLength + length;
      if (headerLength < TBB_MIN_RECORD_HEADER_LENGTH || end > size) {
        return null;
      }
      // Checked before the message is read, so a damaged length never reads up to the whole file.
      if (
        end < size &&
        !(await bytesAt(end, TBB_RECORD_MAGIC.length)).equals(TBB_RECORD_MAGIC)
      ) {
        return null;
      }
      const text = (await bytesAt(offset + headerLength, length)).toString(
        'latin1',
      );
      messages.push({
        identity: identityOf(text.split('\n')),
        deleted:
          (header.readUInt32LE(TBB_STATUS_OFFSET) & TBB_STATUS_DELETED) !== 0,
      });
      offset = end;
    }
    return messages;
  } finally {
    await handle.close();
  }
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

/** An mbox names its folder by its file, a The Bat! base by its directory; a `.sbd` directory holds subfolders. */
function folderPathOf(path: string, format: OracleMailbox['format']): string {
  const segments = path.split('/');
  const file = segments.pop() ?? '';
  const folders = segments.map((directory) =>
    directory.length > SUBFOLDER_DIRECTORY_SUFFIX.length &&
    directory.endsWith(SUBFOLDER_DIRECTORY_SUFFIX)
      ? directory.slice(0, -SUBFOLDER_DIRECTORY_SUFFIX.length)
      : directory,
  );
  return (format === 'mbox' ? [...folders, file] : folders).join('/');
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

async function readCandidate(
  candidate: Candidate,
  options: { chunkSize?: number },
): Promise<OracleMailbox | null> {
  const { relative: path, absolute, size, siblings } = candidate;
  if (size === 0) {
    return siblings.has(`${path.split('/').pop()}.msf`)
      ? {
          path,
          format: 'mbox',
          folderPath: folderPathOf(path, 'mbox'),
          messages: [],
        }
      : null;
  }
  const format = sniff(await readHead(absolute));
  if (format === null) return null;
  return {
    path,
    format,
    folderPath: folderPathOf(path, format),
    messages:
      format === 'mbox'
        ? await readMboxMessages(absolute, options)
        : await readTbbMessages(absolute, size),
  };
}

export async function readArchive(
  root: string,
  options: { chunkSize?: number } = {},
): Promise<OracleMailbox[]> {
  const mailboxes: OracleMailbox[] = [];
  for (const candidate of await listFiles(root)) {
    const mailbox = await readCandidate(candidate, options);
    if (mailbox !== null) mailboxes.push(mailbox);
  }
  return mailboxes.sort((a, b) => (a.path < b.path ? -1 : +(a.path > b.path)));
}

function liveIdentities(mailboxes: readonly OracleMailbox[]): Set<string> {
  const live = new Set<string>();
  for (const { messages } of mailboxes) {
    for (const { identity, deleted } of messages ?? []) {
      if (!deleted) live.add(identity);
    }
  }
  return live;
}

export interface OracleTotals {
  live: number;
  withDeleted: number;
}

/** Distinct messages of the archive; `null` where a base the oracle cannot follow may hold more. */
export function countMessages(
  mailboxes: readonly OracleMailbox[],
): OracleTotals | null {
  if (mailboxes.some(({ messages }) => messages === null)) return null;
  const all = new Set<string>();
  for (const { messages } of mailboxes) {
    for (const { identity } of messages ?? []) all.add(identity);
  }
  return { live: liveIdentities(mailboxes).size, withDeleted: all.size };
}

/** Distinct messages per folder; with `includeDeleted`, a deleted copy counts when no copy of its message is live. */
export function countFolders(
  mailboxes: readonly OracleMailbox[],
  { includeDeleted }: { includeDeleted: boolean },
): OracleFolder[] {
  const live = liveIdentities(mailboxes);
  const hasUnreadBase = mailboxes.some(({ messages }) => messages === null);
  const folders = new Map<string, { members: Set<string>; known: boolean }>();
  for (const { folderPath, messages } of mailboxes) {
    const folder = folders.get(folderPath) ?? {
      members: new Set<string>(),
      known: true,
    };
    folders.set(folderPath, folder);
    if (messages === null) {
      folder.known = false;
      continue;
    }
    for (const { identity, deleted } of messages) {
      if (!deleted) {
        folder.members.add(identity);
      } else if (includeDeleted && !live.has(identity)) {
        folder.members.add(identity);
        // An unread base may hold a live copy, which would take this one out.
        if (hasUnreadBase) folder.known = false;
      }
    }
  }
  return [...folders]
    .sort(([a], [b]) => (a < b ? -1 : +(a > b)))
    .map(([folderPath, { members, known }]) => ({
      folderPath,
      messages: known ? members.size : null,
    }));
}
