import type { FolderNode } from '../../core/archive/model';

export interface VisibleNode {
  /** The name the tree shows. */
  name: string;
  path: string;
  depth: number;
  hasChildren: boolean;
  expanded: boolean;
  parentPath: string | null;
}

export type TreeAction =
  { kind: 'focus' | 'expand' | 'collapse'; path: string } | { kind: 'none' };

const NONE: TreeAction = { kind: 'none' };

export function visibleNodes(
  root: FolderNode,
  collapsed: ReadonlySet<string>,
): VisibleNode[] {
  const nodes: VisibleNode[] = [];
  const walk = (node: FolderNode, depth: number, parentPath: string | null) => {
    const hasChildren = node.children.length > 0;
    const expanded = hasChildren && !collapsed.has(node.path);
    nodes.push({
      name: node.name,
      path: node.path,
      depth,
      hasChildren,
      expanded,
      parentPath,
    });
    if (expanded) {
      node.children.forEach((child) => walk(child, depth + 1, node.path));
    }
  };
  walk(root, 0, null);
  return nodes;
}

/** The display name of the folder at `path`, or null when the tree has none. */
export function folderNameAt(root: FolderNode, path: string): string | null {
  if (root.path === path) return root.name;
  for (const child of root.children) {
    const name = folderNameAt(child, path);
    if (name !== null) return name;
  }
  return null;
}

/** The folder's name in the tree, else the last part of its path; null for all folders (''). */
export function folderLabel(root: FolderNode, path: string): string | null {
  if (path === '') return null;
  return (
    folderNameAt(root, path) ??
    path.slice(path.lastIndexOf('/') + 1).normalize('NFC')
  );
}

const focus = (node: VisibleNode | undefined): TreeAction =>
  node ? { kind: 'focus', path: node.path } : NONE;

/** The keys of the APG tree pattern. */
export function treeKey(
  nodes: readonly VisibleNode[],
  focused: string,
  key: string,
): TreeAction {
  const index = nodes.findIndex((node) => node.path === focused);
  const node = nodes[index];
  if (!node) return NONE;
  switch (key) {
    case 'ArrowDown':
      return focus(nodes[index + 1]);
    case 'ArrowUp':
      return focus(nodes[index - 1]);
    case 'Home':
      return focus(nodes[0]);
    case 'End':
      return focus(nodes[nodes.length - 1]);
    case 'ArrowRight':
      if (!node.hasChildren) return NONE;
      return node.expanded
        ? focus(nodes[index + 1])
        : { kind: 'expand', path: node.path };
    case 'ArrowLeft':
      if (node.parentPath === null) return NONE;
      if (node.expanded) return { kind: 'collapse', path: node.path };
      return focus(nodes.find(({ path }) => path === node.parentPath));
    default:
      return NONE;
  }
}

export const TYPE_AHEAD_RESET_MS = 500;

export interface TypedPrefix {
  readonly text: string;
  readonly at: number;
}

/** The prefix after typing `key` at `now`: appended within TYPE_AHEAD_RESET_MS of the last key, else started anew. */
export function nextTypedPrefix(
  previous: TypedPrefix | undefined,
  key: string,
  now: number,
): TypedPrefix {
  const appends =
    previous !== undefined && now - previous.at <= TYPE_AHEAD_RESET_MS;
  return { text: appends ? previous.text + key : key, at: now };
}

// A name read from disk can be decomposed while a typed letter is composed.
const comparable = (text: string) => text.normalize('NFC').toLowerCase();

/** The folder to focus for a typed prefix: after `focused` for one letter or one letter repeated, from `focused` for more, wrapping; names compared in NFC lower case. */
export function typeAheadTarget(
  nodes: readonly VisibleNode[],
  focused: string,
  prefix: string,
): string | undefined {
  const typed = comparable(prefix);
  const [first = ''] = typed;
  // Typing one letter again steps through the folders that start with it, as the APG tree pattern does.
  const steps = [...typed].every((character) => character === first);
  const wanted = steps ? first : typed;
  const focusedIndex = nodes.findIndex(({ path }) => path === focused);
  const start = Math.max(0, focusedIndex + (steps ? 1 : 0));
  const ordered = [...nodes.slice(start), ...nodes.slice(0, start)];
  return ordered.find(({ name }) => comparable(name).startsWith(wanted))?.path;
}
