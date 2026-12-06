import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { simpleMessage } from '../../../scripts/fixtures/mbox';
import { tbbFile, tbiFile } from '../../../scripts/fixtures/tbb';
import { writeFixtureTree } from '../../../scripts/fixtures/writeFixtureTree';

export const THEBAT_ROOT_NAME = 'bat-root';

const BASES: [path: string, messages: number][] = [
  // Depth 4, plain name. Clients holds a base and has subfolders.
  ['anna.berg@example.org/Inbox/Clients/MESSAGES.tbb', 2],
  ['kontakt.shop@example.net/Orders/Open Orders/MESSAGES.tbb', 1],
  ['ops.team@example.com/Archive/Reports/MESSAGES.tbb', 1],
  // Depth 5 to 7, dated names.
  [
    'anna.berg@example.org/Inbox/Clients/Old Clients/MESSAGES.v20190101-a1b2c3d4.tbb',
    1,
  ],
  [
    'anna.berg@example.org/Inbox/Clients/Old Clients/Year 2018/Quarter 4/MESSAGES.v20181001-c0ffee11.tbb',
    3,
  ],
  [
    'kontakt.shop@example.net/Orders/Open Orders/Rush/MESSAGES.v20200202-beef0001.tbb',
    2,
  ],
  [
    'kontakt.shop@example.net/Orders/Open Orders/Rush/Express Lane/MESSAGES.v20200202-beef0002.tbb',
    1,
  ],
  [
    'ops.team@example.com/Archive/Reports/Monthly Reports/MESSAGES.v20210101-dead0001.tbb',
    2,
  ],
  [
    'ops.team@example.com/Archive/Reports/Monthly Reports/Spring/April/Week 1/MESSAGES.v20210401-dead0002.tbb',
    1,
  ],
];

// Folders that hold only an index file lie between bases and are no mailboxes.
const INDEX_ONLY = [
  'anna.berg@example.org/Inbox/Clients/Old Clients/Year 2018/MESSAGES.v20181001-0badf00d.tbi',
  'ops.team@example.com/Archive/Reports/Monthly Reports/Spring/MESSAGES.v20210301-0badf00e.tbi',
];

export const THEBAT_MAILBOX_COUNT = BASES.length;

function messageText(base: number, index: number): string {
  return simpleMessage({
    from: 'sender@example.org',
    to: 'reader@example.org',
    subject: `Message ${index} of base ${base}`,
    date: new Date(Date.UTC(2020, 0, 1 + index)),
    messageId: `<${base}.${index}@example.org>`,
    body: 'Body.',
  }).replaceAll('\n', '\r\n');
}

/** A The Bat! tree of made-up accounts, deeper and wider than the checked-in fixture. */
export function writeTheBatTree(): { root: string; cleanUp: () => void } {
  const parent = mkdtempSync(join(tmpdir(), 'exhumail-thebat-'));
  const tree = new Map<string, Uint8Array>();
  BASES.forEach(([path, count], base) => {
    tree.set(
      path,
      tbbFile(
        Array.from({ length: count }, (_, index) => ({
          receivedAt: 1_600_000_000 + index,
          flags: 0,
          message: messageText(base, index),
        })),
      ),
    );
    if (path.includes('/MESSAGES.v')) {
      tree.set(path.replace(/\.tbb$/, '.tbi'), tbiFile(count));
    }
  });
  for (const path of INDEX_ONLY) tree.set(path, tbiFile(1));
  const root = join(parent, THEBAT_ROOT_NAME);
  writeFixtureTree(root, tree);
  return {
    root,
    cleanUp: () => rmSync(parent, { recursive: true, force: true }),
  };
}
