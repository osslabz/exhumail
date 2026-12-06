import type { FolderNode } from '../../core/archive/model';

export interface VisibleNode {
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
    nodes.push({ path: node.path, depth, hasChildren, expanded, parentPath });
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
