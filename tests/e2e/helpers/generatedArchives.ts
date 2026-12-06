import {
  closeSync,
  mkdirSync,
  openSync,
  truncateSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { mboxFile, simpleMessage } from '../../../scripts/fixtures/mbox';
import { FIXTURE_NOW } from './archiveFixtures';

const PADDING_HEADER_LINES = 2_200;
const PADDING_HEADER_VALUE = 'a'.repeat(1_000);

function createArchiveDir(parentDir: string, archiveName: string): string {
  const archiveDir = join(parentDir, archiveName);
  mkdirSync(archiveDir);
  return archiveDir;
}

const message = (subject: string, messageId: string, date = FIXTURE_NOW) =>
  simpleMessage({
    from: 'sender@example.org',
    to: 'reader@example.org',
    subject,
    date,
    messageId,
    body: 'Body.',
  });

const entryOf = (text: string) => ({
  dialect: 'dash-date' as const,
  eol: 'lf' as const,
  envelopeDate: FIXTURE_NOW,
  message: text,
});

/** One Inbox mailbox of distinct messages `Large message <n>`; returns the archive directory. */
export function writeLargeArchive(parentDir: string, messages: number): string {
  return writeLargeMailboxArchive(parentDir, 'Inbox', messages);
}

/** One mailbox at `mailboxPath` of distinct messages `Large message <n>`; returns the archive directory. */
export function writeLargeMailboxArchive(
  parentDir: string,
  mailboxPath: string,
  messages: number,
): string {
  const archiveDir = createArchiveDir(parentDir, 'large-archive');
  const entries = Array.from({ length: messages }, (_, index) =>
    entryOf(
      message(`Large message ${index + 1}`, `<large-${index + 1}@example.org>`),
    ),
  );
  const mailboxFile = join(archiveDir, mailboxPath);
  mkdirSync(dirname(mailboxFile), { recursive: true });
  writeFileSync(mailboxFile, mboxFile(entries));
  return archiveDir;
}

const SPARSE_MAILBOX_BYTES = 1_100_000_000;
const SPARSE_MESSAGE_COUNT = 1000;
const SPARSE_MESSAGE_BYTES = SPARSE_MAILBOX_BYTES / SPARSE_MESSAGE_COUNT;
const SPARSE_MESSAGE_HEAD =
  'From - Mon Jan  1 00:00:00 2024\nFrom: a@example.org\n\nx\n';

/** A sparse 1.1 GB Inbox of 1,000 short messages padded with zeros; returns the archive directory. */
export function writeLargeSparseArchive(parentDir: string): string {
  const archiveDir = createArchiveDir(parentDir, 'large-archive');
  const inbox = join(archiveDir, 'Inbox');
  // Many small messages, so a cancel lands at the next message instead of after parsing one 1.1 GB message.
  const fd = openSync(inbox, 'w');
  for (let i = 0; i < SPARSE_MESSAGE_COUNT; i++) {
    writeSync(fd, SPARSE_MESSAGE_HEAD, i * SPARSE_MESSAGE_BYTES);
    // The next separator only counts at the start of a line.
    writeSync(fd, '\n', (i + 1) * SPARSE_MESSAGE_BYTES - 1);
  }
  closeSync(fd);
  truncateSync(inbox, SPARSE_MAILBOX_BYTES);
  return archiveDir;
}

/** An Inbox of three messages around midnight of New Year 2020 in Berlin. */
export function writeNewYearArchive(parentDir: string): string {
  const archiveDir = createArchiveDir(parentDir, 'new-year-archive');
  const entries = (
    [
      ["Late on New Year's Eve", '2019-12-31T22:30:00Z'],
      ['Just after midnight', '2019-12-31T23:00:00Z'],
      ["New Year's noon", '2020-01-01T11:00:00Z'],
    ] as const
  ).map(([subject, date], index) =>
    entryOf(
      message(subject, `<new-year-${index + 1}@example.org>`, new Date(date)),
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

/** Underscores and dots give the browser no place to break the line. */
export const UNBROKEN_FOLDER_NAME =
  'Archived_mail_from_the_old_server.before_the_move.kept_for_reference';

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

const singlePartMessage = (
  from: string,
  contentType: string,
  subject: string,
  messageId: string,
  body: string,
) =>
  [
    `From: ${from}`,
    'To: reader@example.org',
    `Subject: ${subject}`,
    'Date: Fri, 13 Mar 2020 12:00:00 +0000',
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    `Content-Type: ${contentType}`,
    '',
    body,
    '',
  ].join('\n');

const htmlMessage = (subject: string, messageId: string, html: string) =>
  singlePartMessage(
    'news@example.org',
    'text/html; charset=utf-8',
    subject,
    messageId,
    html,
  );

/** Inbox: a newsletter on a colored body, remote CSS only, hostile base elements, remote images, a right-to-left body. */
export function writeNewsletterArchive(
  parentDir: string,
  remoteOrigin: string,
): string {
  const archiveDir = createArchiveDir(parentDir, 'newsletter-archive');
  writeFileSync(
    join(archiveDir, 'Inbox'),
    mboxFile([
      entryOf(
        htmlMessage(
          'Newsletter',
          '<newsletter@example.org>',
          '<html><body bgcolor="#102030" text="#ffffff"><p id="copy">Hello</p></body></html>',
        ),
      ),
      entryOf(
        htmlMessage(
          'Styled only',
          '<styled@example.org>',
          `<html><head><style>@import url("${remoteOrigin}/import.css");</style></head><body><p id="copy" style="background-image: url('${remoteOrigin}/bg.png')">Hello</p></body></html>`,
        ),
      ),
      entryOf(
        htmlMessage(
          'Base tricks',
          '<base-tricks@example.org>',
          `<html><head><base x"y></head><body><base href=x'y><p id="copy">Don't lose this</p></body></html>`,
        ),
      ),
      entryOf(
        htmlMessage(
          'Blocked images',
          '<blocked-images@example.org>',
          '<html><head><style>table img { display: block; }</style></head><body>' +
            `<p><img id="banner" src="${remoteOrigin}/banner.png" width="600" alt="Banner"></p>` +
            `<p><img id="letter" src="${remoteOrigin}/letter.png" width="600" alt="A"></p>` +
            `<p><img id="hero" src="${remoteOrigin}/hero.png" style="width:100%;max-width:600px;height:auto" alt="Hero image"></p>` +
            `<p><img id="spacer" src="${remoteOrigin}/spacer.png" width="600" alt=""></p>` +
            `<p><img id="bare" src="${remoteOrigin}/bare.png" width="600"></p>` +
            `<p><img id="tracker" src="${remoteOrigin}/tracker.png" alt=""></p>` +
            `<p><img id="sized" src="${remoteOrigin}/sized.png" width="120" height="40" alt="Logo"></p>` +
            `<table><tr><td><img id="cell" src="${remoteOrigin}/cell.png" width="120" height="40" alt="Logo"></td></tr></table>` +
            '</body></html>',
        ),
      ),
      entryOf(
        htmlMessage(
          'Right to left',
          '<right-to-left@example.org>',
          '<html><body dir="rtl"><p id="copy">Hello</p></body></html>',
        ),
      ),
    ]),
  );
  return archiveDir;
}

export const READER_EDGE_SUBJECTS = {
  links: 'Links in plain text',
  recipients: 'Many recipients',
  rtl: 'שלום עולם',
  rtlLong:
    'סיכום הפגישה השבועית של צוות הפיתוח והתכנון לקראת השקת הגרסה החדשה של המערכת בחודש הבא, כולל לוח הזמנים המעודכן ורשימת המשימות הפתוחות',
} as const;

export const RTL_SENDER = 'דוד כהן';

/** Ends in a right-to-left letter, so a size written after it could join its run. */
export const RTL_ATTACHMENT = 'דוח שנתי';

const encodedWord = (text: string) =>
  `=?utf-8?B?${Buffer.from(text).toString('base64')}?=`;

/** Wider than a phone screen, with no place to break. */
export const UNBROKEN_ADDRESS = `${'unbroken'.repeat(10)}@example.org`;

/** `<prefix>01@example.org`, … */
const numberedAddresses = (prefix: string, count: number) =>
  Array.from(
    { length: count },
    (_, index) => `${prefix}${String(index + 1).padStart(2, '0')}@example.org`,
  );

/** The addresses as one folded header value. */
const foldedAddresses = (addresses: readonly string[]) =>
  addresses.join(',\n ');

/** An Inbox of plain-text messages for reader edge cases; returns the archive directory. */
export function writeReaderEdgeArchive(parentDir: string): string {
  const archiveDir = createArchiveDir(parentDir, 'reader-edge-archive');
  // The unbroken address takes the place of c01, so the line keeps its 30 addresses.
  const copyAddresses = [
    UNBROKEN_ADDRESS,
    ...numberedAddresses('c', 30).slice(1),
  ];
  writeFileSync(
    join(archiveDir, 'Inbox'),
    mboxFile([
      entryOf(
        singlePartMessage(
          'links@example.org',
          'text/plain; charset=utf-8',
          READER_EDGE_SUBJECTS.links,
          '<links@example.org>',
          [
            'See https://example.com/page, or the wiki (https://example.com/wiki/Foo_(bar)).',
            'Write to alice@example.com.',
            'Old site: www.example.org.',
            'Not links: javascript:alert(1) ftp://example.com/file',
          ].join('\n'),
        ),
      ),
      entryOf(
        [
          'From: sender@example.org',
          `To: ${foldedAddresses(numberedAddresses('r', 60))}`,
          `Cc: ${foldedAddresses(copyAddresses)}`,
          `Subject: ${READER_EDGE_SUBJECTS.recipients}`,
          'Date: Fri, 13 Mar 2020 12:00:00 +0000',
          'Message-ID: <recipients@example.org>',
          '',
          'Hello.',
          '',
        ].join('\n'),
      ),
      entryOf(
        singlePartMessage(
          `${encodedWord(RTL_SENDER)} <david@example.org>`,
          'multipart/mixed; boundary="rtl"',
          encodedWord(READER_EDGE_SUBJECTS.rtl),
          '<rtl@example.org>',
          [
            '--rtl',
            'Content-Type: text/plain; charset=utf-8',
            '',
            'שלום',
            '--rtl',
            'Content-Type: application/pdf',
            `Content-Disposition: attachment; filename*=utf-8''${encodeURIComponent(RTL_ATTACHMENT)}`,
            'Content-Transfer-Encoding: base64',
            '',
            'JVBERi0xLjQK',
            '--rtl--',
          ].join('\n'),
        ),
      ),
      entryOf(
        singlePartMessage(
          `${encodedWord(RTL_SENDER)} <david@example.org>`,
          'text/plain; charset=utf-8',
          encodedWord(READER_EDGE_SUBJECTS.rtlLong),
          '<rtl-long@example.org>',
          'שלום',
        ),
      ),
    ]),
  );
  return archiveDir;
}

export const NFD_ROOT_NAME = 'Ablage Ma\u0308rz';

/** An archive whose directory name is in NFD form, with one Inbox of one message. */
export function writeNfdNamedArchive(parentDir: string): string {
  const archiveDir = createArchiveDir(parentDir, NFD_ROOT_NAME);
  writeFileSync(
    join(archiveDir, 'Inbox'),
    mboxFile([entryOf(message('Only message', '<only@example.org>'))]),
  );
  return archiveDir;
}

/** An Inbox of one message `Without sender` whose From header is empty. */
export function writeNoSenderArchive(parentDir: string): string {
  const archiveDir = createArchiveDir(parentDir, 'no-sender-archive');
  const noSender = simpleMessage({
    from: '',
    to: 'reader@example.org',
    subject: 'Without sender',
    date: FIXTURE_NOW,
    messageId: '<no-sender@example.org>',
    body: 'Body.',
  });
  writeFileSync(join(archiveDir, 'Inbox'), mboxFile([entryOf(noSender)]));
  return archiveDir;
}

function writeStoredTwiceArchive(
  parentDir: string,
  archiveName: string,
  subject: string,
): string {
  const archiveDir = createArchiveDir(parentDir, archiveName);
  const twice = entryOf(message(subject, '<twice@example.org>'));
  writeFileSync(join(archiveDir, 'Inbox'), mboxFile([twice, twice]));
  return archiveDir;
}

/** An Inbox holding the same message twice. */
export function writeDuplicateArchive(parentDir: string): string {
  return writeStoredTwiceArchive(
    parentDir,
    'duplicate-archive',
    'Stored twice',
  );
}

export const LONG_SUBJECT =
  'A subject so long that the message list has to cut it off before the end, even on a wide screen with the folders shown beside it';

/** An Inbox holding a message with `LONG_SUBJECT` twice. */
export function writeLongSubjectCopyArchive(parentDir: string): string {
  return writeStoredTwiceArchive(
    parentDir,
    'long-subject-copy-archive',
    LONG_SUBJECT,
  );
}

/** `Kept and deleted` in Inbox and, flagged deleted, in the subfolder Old; Inbox holds one more message. */
export function writeDeletedCopyArchive(parentDir: string): string {
  const archiveDir = createArchiveDir(parentDir, 'deleted-copy-archive');
  const kept = message('Kept and deleted', '<kept@example.org>');
  writeFileSync(
    join(archiveDir, 'Inbox'),
    mboxFile([
      entryOf(kept),
      entryOf(message('Other message', '<other@example.org>')),
    ]),
  );
  mkdirSync(join(archiveDir, 'Inbox.sbd'));
  writeFileSync(
    join(archiveDir, 'Inbox.sbd', 'Old'),
    mboxFile([entryOf(`X-Mozilla-Status: 0009\n${kept}`)]),
  );
  return archiveDir;
}

export const UNREAD_DELETED_SUBJECT = 'Unread and deleted';

/** An Inbox of `Unread and deleted`, flagged deleted and never read, beside one plain message. */
export function writeUnreadDeletedArchive(parentDir: string): string {
  const archiveDir = createArchiveDir(parentDir, 'unread-deleted-archive');
  writeFileSync(
    join(archiveDir, 'Inbox'),
    mboxFile([
      entryOf(
        `X-Mozilla-Status: 0008\n${message(UNREAD_DELETED_SUBJECT, '<unread-deleted@example.org>')}`,
      ),
      entryOf(message('Other message', '<other@example.org>')),
    ]),
  );
  return archiveDir;
}

export const MANY_FOLDERS = 72;

/** Mailboxes `Folder 01` to `Folder NN` at the root, each with two messages and one marked deleted; ids unique per folder. */
export function writeManyFolderArchive(
  parentDir: string,
  folders: number,
): string {
  const archiveDir = createArchiveDir(parentDir, 'many-folders');
  for (let folder = 1; folder <= folders; folder++) {
    const number = String(folder).padStart(2, '0');
    const messageOf = (index: number) =>
      message(
        `Message ${index} of folder ${number}`,
        `<folder-${number}.${index}@example.org>`,
      );
    writeFileSync(
      join(archiveDir, `Folder ${number}`),
      mboxFile([
        entryOf(messageOf(1)),
        entryOf(messageOf(2)),
        entryOf(`X-Mozilla-Status: 0009\n${messageOf(3)}`),
      ]),
    );
  }
  return archiveDir;
}

/** `Kept twice` in Inbox and in the subfolder Old; Inbox holds one more message. */
export function writeNestedCopyArchive(parentDir: string): string {
  const archiveDir = createArchiveDir(parentDir, 'nested-copy-archive');
  const kept = message('Kept twice', '<kept-twice@example.org>');
  writeFileSync(
    join(archiveDir, 'Inbox'),
    mboxFile([
      entryOf(kept),
      entryOf(message('Other message', '<other@example.org>')),
    ]),
  );
  mkdirSync(join(archiveDir, 'Inbox.sbd'));
  writeFileSync(
    join(archiveDir, 'Inbox.sbd', 'Old'),
    mboxFile([entryOf(kept)]),
  );
  return archiveDir;
}

/** The mailbox of `writeTwoMessageArchive`, optionally without the message `Doomed`. */
export function twoMessageMailbox(withDoomed: boolean): Uint8Array {
  const keeper = entryOf(message('Keeper', '<keeper@example.org>'));
  const doomed = entryOf(message('Doomed', '<doomed@example.org>'));
  return mboxFile(withDoomed ? [keeper, doomed] : [keeper]);
}

/** An Inbox of the messages `Keeper` and `Doomed`. */
export function writeTwoMessageArchive(parentDir: string): string {
  const archiveDir = createArchiveDir(parentDir, 'two-message-archive');
  writeFileSync(join(archiveDir, 'Inbox'), twoMessageMailbox(true));
  return archiveDir;
}

function writeKeeperMail(
  parentDir: string,
  year: string,
  mailbox: string,
): string {
  const archiveDir = createArchiveDir(
    createArchiveDir(parentDir, year),
    'Mail',
  );
  writeFileSync(join(archiveDir, mailbox), twoMessageMailbox(false));
  return archiveDir;
}

/** `2015/Mail` (Inbox of `Keeper`) and `2019/Mail` (Archive of `Keeper`): two same-named folders, other mailboxes. */
export function writeSameNamedFolders(parentDir: string): {
  first: string;
  second: string;
} {
  return {
    first: writeKeeperMail(parentDir, '2015', 'Inbox'),
    second: writeKeeperMail(parentDir, '2019', 'Archive'),
  };
}

export const HUGE_MESSAGE_BYTES = 6_000_000;

/** An Inbox with one message of about `HUGE_MESSAGE_BYTES`, more than the Source view shows. */
export function writeHugeMessageArchive(parentDir: string): string {
  const archiveDir = createArchiveDir(parentDir, 'huge-archive');
  const line = 'x'.repeat(75);
  const body = Array.from(
    { length: Math.ceil(HUGE_MESSAGE_BYTES / 76) },
    () => line,
  ).join('\n');
  writeFileSync(
    join(archiveDir, 'Inbox'),
    mboxFile([
      entryOf(
        message('Huge message', '<huge@example.org>').replace('Body.', body),
      ),
    ]),
  );
  return archiveDir;
}
