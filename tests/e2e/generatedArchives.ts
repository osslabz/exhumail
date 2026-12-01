import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mboxFile, simpleMessage } from '../../scripts/fixtures/mbox';

const PADDING_HEADER_LINES = 2_200;
const PADDING_HEADER_VALUE = 'a'.repeat(1_000);

function createArchiveDir(parentDir: string, archiveName: string): string {
  const archiveDir = join(parentDir, archiveName);
  mkdirSync(archiveDir);
  return archiveDir;
}

const message = (subject: string, messageId: string) =>
  simpleMessage({
    from: 'sender@example.org',
    to: 'reader@example.org',
    subject,
    date: new Date('2020-03-13T12:00:00Z'),
    messageId,
    body: 'Body.',
  });

const entryOf = (text: string) => ({
  dialect: 'dash-date' as const,
  eol: 'lf' as const,
  envelopeDate: new Date('2020-03-13T12:00:00Z'),
  message: text,
});

/** One Inbox mailbox of distinct messages `Large message <n>`; returns the archive directory. */
export function writeLargeArchive(parentDir: string, messages: number): string {
  const archiveDir = createArchiveDir(parentDir, 'large-archive');
  const entries = Array.from({ length: messages }, (_, index) =>
    entryOf(
      message(`Large message ${index + 1}`, `<large-${index + 1}@example.org>`),
    ),
  );
  writeFileSync(join(archiveDir, 'Inbox'), mboxFile(entries));
  return archiveDir;
}

/** An Inbox of one good message and one whose header block is too large to parse. */
export function writeProblemArchive(parentDir: string): string {
  const archiveDir = createArchiveDir(parentDir, 'problem-archive');
  const oversizedHeaders = [
    ...Array.from(
      { length: PADDING_HEADER_LINES },
      () => `X-Pad: ${PADDING_HEADER_VALUE}`,
    ),
    '',
    'Body.',
    '',
  ].join('\n');
  writeFileSync(
    join(archiveDir, 'Inbox'),
    mboxFile([
      entryOf(message('Fine message', '<fine@example.org>')),
      entryOf(oversizedHeaders),
    ]),
  );
  return archiveDir;
}

export const LONG_FOLDER_NAME =
  'A folder with a name that is far too long for the search scope chip';

/** One mailbox named `LONG_FOLDER_NAME` holding one message. */
export function writeLongFolderNameArchive(parentDir: string): string {
  const archiveDir = createArchiveDir(parentDir, 'long-folder-archive');
  writeFileSync(
    join(archiveDir, LONG_FOLDER_NAME),
    mboxFile([entryOf(message('Only message', '<only@example.org>'))]),
  );
  return archiveDir;
}
