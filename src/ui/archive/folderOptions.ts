import type { FolderNode } from '../../core/archive/model';

export interface FolderOption {
  /** The raw folder path. */
  value: string;
  /** NFC display names below the root, joined with ' / '. */
  label: string;
}

/** Every folder below the root in tree order. */
export function folderOptions(root: FolderNode): FolderOption[] {
  const options: FolderOption[] = [];
  const visit = (node: FolderNode, names: readonly string[]) => {
    const path = [...names, node.name.normalize('NFC')];
    options.push({ value: node.path, label: path.join(' / ') });
    node.children.forEach((child) => visit(child, path));
  };
  root.children.forEach((child) => visit(child, []));
  return options;
}
