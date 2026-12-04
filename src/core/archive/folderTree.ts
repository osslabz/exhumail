import { MAILBOX_FORMATS } from '../readers/mailboxFormats';
import type { DetectedMailbox, FolderNode, MailboxFormat } from './model';

const SUBFOLDER_DIRECTORY_SUFFIX = '.sbd';

const collator = new Intl.Collator('en', {
  numeric: true,
  sensitivity: 'base',
});

const toFolderName = (directory: string) =>
  directory.length > SUBFOLDER_DIRECTORY_SUFFIX.length &&
  directory.endsWith(SUBFOLDER_DIRECTORY_SUFFIX)
    ? directory.slice(0, -SUBFOLDER_DIRECTORY_SUFFIX.length)
    : directory;

export function folderPathOf(
  mailboxPath: string,
  format: MailboxFormat,
): string {
  const segments = mailboxPath.split('/');
  const fileName = segments.pop() as string;
  const folders = segments.map(toFolderName);
  return (
    MAILBOX_FORMATS[format].folderNamedBy === 'file'
      ? [...folders, fileName]
      : folders
  ).join('/');
}

const createNode = (name: string, path: string): FolderNode => ({
  name: name.normalize('NFC'),
  path,
  mailboxes: [],
  children: [],
});

const sortChildren = (node: FolderNode): void => {
  node.children.sort(
    (a, b) =>
      collator.compare(a.name, b.name) ||
      (a.path < b.path ? -1 : +(a.path > b.path)),
  );
  node.children.forEach(sortChildren);
};

export function buildFolderTree(
  rootName: string,
  mailboxes: readonly DetectedMailbox[],
): FolderNode {
  const root = createNode(rootName, '');
  const nodesByPath = new Map<string, FolderNode>([['', root]]);

  const nodeAt = (path: string): FolderNode => {
    const existing = nodesByPath.get(path);
    if (existing) return existing;
    const separator = path.lastIndexOf('/');
    const parent = nodeAt(path.slice(0, Math.max(separator, 0)));
    const node = createNode(path.slice(separator + 1), path);
    parent.children.push(node);
    nodesByPath.set(path, node);
    return node;
  };

  for (const mailbox of mailboxes) {
    nodeAt(mailbox.folderPath).mailboxes.push(mailbox);
  }
  sortChildren(root);
  return root;
}
