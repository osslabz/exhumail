import { describe, expect, it } from 'vitest';
import {
  buildFolderTree,
  folderPathOf,
} from '../../../../src/core/archive/folderTree';
import type {
  DetectedMailbox,
  FolderNode,
  MailboxFormat,
} from '../../../../src/core/archive/model';

const mailbox = (path: string, format: MailboxFormat): DetectedMailbox => ({
  path,
  format,
  size: 1,
  lastModified: 1,
  folderPath: folderPathOf(path, format),
});

const treeOf = (
  paths: string[],
  format: MailboxFormat = 'mbox',
  rootName = 'root',
) =>
  buildFolderTree(
    rootName,
    paths.map((path) => mailbox(path, format)),
  );

const child = (node: FolderNode, name: string): FolderNode => {
  const found = node.children.find((candidate) => candidate.name === name);
  if (!found) throw new Error(`no child ${name}`);
  return found;
};

const pathsOf = (mailboxes: DetectedMailbox[]) =>
  mailboxes.map((entry) => entry.path);

describe('folderPathOf', () => {
  it('drops .sbd from directories and keeps the mbox file name', () => {
    expect(folderPathOf('INBOX.sbd/Archiv.sbd/2019', 'mbox')).toBe(
      'INBOX/Archiv/2019',
    );
  });

  it('uses only the directories for a tbb file', () => {
    expect(folderPathOf('acc/Inbox/MESSAGES.tbb', 'tbb')).toBe('acc/Inbox');
  });
});

describe('folderPathOf edge cases', () => {
  it('keeps a directory named exactly .sbd', () => {
    expect(folderPathOf('.sbd/Inbox', 'mbox')).toBe('.sbd/Inbox');
  });
});

describe('buildFolderTree', () => {
  it('merges an mbox and its .sbd children into one node', () => {
    const root = treeOf(['Inbox', 'Inbox.sbd/Archiv']);
    expect(root.children.map((node) => node.name)).toEqual(['Inbox']);
    const inbox = child(root, 'Inbox');
    expect(pathsOf(inbox.mailboxes)).toEqual(['Inbox']);
    expect(inbox.children.map((node) => node.name)).toEqual(['Archiv']);
  });

  it('maps nested .sbd levels to nested folders', () => {
    const root = treeOf(['INBOX.sbd/Archiv.sbd/2019']);
    const node = child(child(child(root, 'INBOX'), 'Archiv'), '2019');
    expect(node.path).toBe('INBOX/Archiv/2019');
  });

  it('yields an empty parent node for a .sbd without its mbox', () => {
    const inbox = child(treeOf(['Inbox.sbd/web.de']), 'Inbox');
    expect(inbox.mailboxes).toEqual([]);
    expect(inbox.children.map((node) => node.name)).toEqual(['web.de']);
  });

  it('treats a .tbb folder as its directory', () => {
    const root = treeOf(['acc/Inbox/MESSAGES.tbb'], 'tbb');
    const inbox = child(child(root, 'acc'), 'Inbox');
    expect(inbox.path).toBe('acc/Inbox');
    expect(pathsOf(inbox.mailboxes)).toEqual(['acc/Inbox/MESSAGES.tbb']);
  });

  it('attaches a root-level .tbb to the root node', () => {
    const root = treeOf(['MESSAGES.tbb'], 'tbb');
    expect(root.mailboxes).toHaveLength(1);
    expect(root.children).toEqual([]);
  });

  it('shares one node between two .tbb files in a directory', () => {
    const root = treeOf(
      ['Inbox/MESSAGES.tbb', 'Inbox/MESSAGES.v20180429-49736ce7.tbb'],
      'tbb',
    );
    expect(root.children).toHaveLength(1);
    expect(child(root, 'Inbox').mailboxes).toHaveLength(2);
  });

  it('keeps a versioned snapshot as its own folder', () => {
    const root = treeOf(['INBOX', 'INBOX.v20160713-49736ce7']);
    expect(root.children.map((node) => node.name)).toEqual([
      'INBOX',
      'INBOX.v20160713-49736ce7',
    ]);
  });

  it('turns intermediate directories into container nodes', () => {
    const root = treeOf(['ImapMail/host/INBOX']);
    const inbox = child(child(child(root, 'ImapMail'), 'host'), 'INBOX');
    expect(pathsOf(inbox.mailboxes)).toEqual(['ImapMail/host/INBOX']);
    expect(child(root, 'ImapMail').mailboxes).toEqual([]);
  });

  it('uses NFC display names and keeps NFD paths', () => {
    const nfd = 'Büro';
    const root = treeOf([`Mail/${nfd}`], 'mbox', 'Archiv-Büro');
    expect(root.name).toBe('Archiv-Büro');
    const node = child(child(root, 'Mail'), 'Büro');
    expect(node.path).toBe(`Mail/${nfd}`);
  });

  it('sorts children numerically and case-insensitively', () => {
    const root = treeOf(['b', 'A', '10', '9']);
    expect(root.children.map((node) => node.name)).toEqual([
      '9',
      '10',
      'A',
      'b',
    ]);
  });

  it('attaches a mailbox at every level of a deep chain', () => {
    const root = treeOf(['A', 'A.sbd/B', 'A.sbd/B.sbd/C']);
    const a = child(root, 'A');
    const b = child(a, 'B');
    const c = child(b, 'C');
    expect(pathsOf(a.mailboxes)).toEqual(['A']);
    expect(pathsOf(b.mailboxes)).toEqual(['A.sbd/B']);
    expect(pathsOf(c.mailboxes)).toEqual(['A.sbd/B.sbd/C']);
  });

  it('orders NFC and NFD siblings independently of input order', () => {
    const nfd = 'Bu\u0308ro';
    const nfc = 'B\u00fcro';
    const forward = treeOf([nfd, nfc]);
    const backward = treeOf([nfc, nfd]);
    expect(forward.children.map((node) => node.name)).toEqual([nfc, nfc]);
    expect(forward.children.map((node) => node.path)).toEqual(
      backward.children.map((node) => node.path),
    );
    for (const node of forward.children) {
      expect(pathsOf(node.mailboxes)).toEqual([node.path]);
    }
  });

  it('orders names that differ only by case independently of input order', () => {
    const forward = treeOf(['Inbox', 'inbox']);
    const backward = treeOf(['inbox', 'Inbox']);
    expect(forward).toEqual(backward);
  });
});
