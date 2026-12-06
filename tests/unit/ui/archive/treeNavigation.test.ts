import { describe, expect, it } from 'vitest';
import type { FolderNode } from '../../../../src/core/archive/model.ts';
import {
  folderLabel,
  folderNameAt,
  nextTypedPrefix,
  treeKey,
  typeAheadTarget,
  visibleNodes,
} from '../../../../src/ui/archive/treeNavigation.ts';

const node = (
  name: string,
  path: string,
  children: FolderNode[] = [],
): FolderNode => ({ name, path, mailboxes: [], children });

const LOCAL = 'Mail/Local Folders';
const ROOT = node('reader-cases', '', [
  node('Mail', 'Mail', [
    node('Local Folders', LOCAL, [
      node('Bulk', `${LOCAL}/Bulk`),
      node('Inbox', `${LOCAL}/Inbox`, [
        node('Archiv', `${LOCAL}/Inbox/Archiv`),
      ]),
    ]),
  ]),
]);
const none = new Set<string>();

describe('tree navigation', () => {
  it('lists visible nodes depth first', () => {
    const all = visibleNodes(ROOT, none);
    expect(all.map((n) => n.depth)).toEqual([0, 1, 2, 3, 3, 4]);
    expect(all.map((n) => n.path)).toEqual([
      '',
      'Mail',
      LOCAL,
      `${LOCAL}/Bulk`,
      `${LOCAL}/Inbox`,
      `${LOCAL}/Inbox/Archiv`,
    ]);
    expect(all[2]).toEqual({
      name: 'Local Folders',
      path: LOCAL,
      depth: 2,
      hasChildren: true,
      expanded: true,
      parentPath: 'Mail',
    });
    expect(all[0]?.parentPath).toBeNull();
    expect(all[3]).toMatchObject({ hasChildren: false, expanded: false });

    const collapsed = visibleNodes(ROOT, new Set([LOCAL]));
    expect(collapsed.map((n) => n.path)).toEqual(['', 'Mail', LOCAL]);
    expect(collapsed[2]).toMatchObject({ hasChildren: true, expanded: false });
  });

  it('moves with Up and Down without opening nodes', () => {
    const nodes = visibleNodes(ROOT, new Set([LOCAL]));
    expect(treeKey(nodes, '', 'ArrowDown')).toEqual({
      kind: 'focus',
      path: 'Mail',
    });
    expect(treeKey(nodes, 'Mail', 'ArrowUp')).toEqual({
      kind: 'focus',
      path: '',
    });
    expect(treeKey(nodes, LOCAL, 'ArrowDown')).toEqual({ kind: 'none' });
    expect(treeKey(nodes, '', 'ArrowUp')).toEqual({ kind: 'none' });
  });

  it('opens, enters, closes and leaves with Right and Left', () => {
    const open = visibleNodes(ROOT, none);
    const closed = visibleNodes(ROOT, new Set([LOCAL]));
    expect(treeKey(closed, LOCAL, 'ArrowRight')).toEqual({
      kind: 'expand',
      path: LOCAL,
    });
    expect(treeKey(open, LOCAL, 'ArrowRight')).toEqual({
      kind: 'focus',
      path: `${LOCAL}/Bulk`,
    });
    expect(treeKey(open, `${LOCAL}/Bulk`, 'ArrowRight')).toEqual({
      kind: 'none',
    });
    expect(treeKey(open, LOCAL, 'ArrowLeft')).toEqual({
      kind: 'collapse',
      path: LOCAL,
    });
    expect(treeKey(open, `${LOCAL}/Bulk`, 'ArrowLeft')).toEqual({
      kind: 'focus',
      path: LOCAL,
    });
    expect(treeKey(closed, LOCAL, 'ArrowLeft')).toEqual({
      kind: 'focus',
      path: 'Mail',
    });
    expect(treeKey(open, '', 'ArrowLeft')).toEqual({ kind: 'none' });
  });

  it('jumps with Home and End', () => {
    const open = visibleNodes(ROOT, none);
    expect(treeKey(open, LOCAL, 'Home')).toEqual({ kind: 'focus', path: '' });
    expect(treeKey(open, LOCAL, 'End')).toEqual({
      kind: 'focus',
      path: `${LOCAL}/Inbox/Archiv`,
    });
  });

  it('ignores other keys and unknown nodes', () => {
    const open = visibleNodes(ROOT, none);
    expect(treeKey(open, LOCAL, 'a')).toEqual({ kind: 'none' });
    expect(treeKey(open, 'missing', 'ArrowDown')).toEqual({ kind: 'none' });
  });

  it('finds the next folder whose name starts with the typed text', () => {
    const nodes = visibleNodes(ROOT, none);
    const inbox = `${LOCAL}/Inbox`;
    expect(typeAheadTarget(nodes, 'Mail', 'i')).toBe(inbox);
    expect(typeAheadTarget(nodes, inbox, 'i')).toBe(inbox);
    expect(typeAheadTarget(nodes, `${LOCAL}/Inbox/Archiv`, 'b')).toBe(
      `${LOCAL}/Bulk`,
    );
    expect(typeAheadTarget(nodes, LOCAL, 'lo')).toBe(LOCAL);
    expect(typeAheadTarget(nodes, 'Mail', 'x')).toBeUndefined();

    const withUmlaut = visibleNodes(
      node('reader-cases', '', [
        ...ROOT.children,
        node('Ärger'.normalize('NFD'), 'Ärger'),
      ]),
      none,
    );
    expect(typeAheadTarget(withUmlaut, 'Mail', 'ä')).toBe('Ärger');
  });

  it('steps through the folders that start with a letter typed again', () => {
    const nodes = visibleNodes(
      node('archive', '', [
        node('Ideas', 'Ideas'),
        node('Inbox', 'Inbox'),
        node('Invoices', 'Invoices'),
      ]),
      none,
    );
    expect(typeAheadTarget(nodes, 'Ideas', 'ii')).toBe('Inbox');
    expect(typeAheadTarget(nodes, 'Inbox', 'iii')).toBe('Invoices');
    expect(typeAheadTarget(nodes, 'Invoices', 'iii')).toBe('Ideas');
    expect(typeAheadTarget(nodes, 'Ideas', 'in')).toBe('Inbox');
    expect(typeAheadTarget(nodes, 'Inbox', 'in')).toBe('Inbox');
  });

  it('extends the typed text within the reset time, else starts again', () => {
    const first = nextTypedPrefix(undefined, 'l', 0);
    expect(first).toEqual({ text: 'l', at: 0 });
    expect(nextTypedPrefix(first, 'o', 400)).toEqual({ text: 'lo', at: 400 });
    expect(nextTypedPrefix(first, 'o', 501)).toEqual({ text: 'o', at: 501 });
  });

  it('names the folder at a path', () => {
    expect(folderNameAt(ROOT, '')).toBe('reader-cases');
    expect(folderNameAt(ROOT, `${LOCAL}/Inbox/Archiv`)).toBe('Archiv');
    expect(folderNameAt(ROOT, 'missing')).toBeNull();
  });

  it('labels a folder by its tree name, else by its last path part', () => {
    const tree = node('archive', '', [
      node('Mail', 'Mail', [node('Inbox', 'Mail/Inbox')]),
    ]);
    expect(folderLabel(tree, 'Mail/Inbox')).toBe('Inbox');
    expect(folderLabel(tree, 'Archive/Lost')).toBe('Lost');
    expect(folderLabel(tree, 'Lost')).toBe('Lost');
    expect(folderLabel(tree, 'Archive/Cafe\u0301')).toBe('Caf\u00e9');
    expect(folderLabel(tree, '')).toBeNull();
  });
});
