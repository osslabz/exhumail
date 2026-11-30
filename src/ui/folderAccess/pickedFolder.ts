import type { PickedFile, PickedFolder } from '../../worker/api';

/** Splits the root folder off each `webkitRelativePath`, so paths match the directory handle tree. */
export function pickedFolderFromFiles(
  files: ArrayLike<File>,
): PickedFolder | undefined {
  let rootName: string | undefined;
  const picked: PickedFile[] = [];
  for (const file of Array.from(files)) {
    const slash = file.webkitRelativePath.indexOf('/');
    if (slash < 0) continue;
    rootName ??= file.webkitRelativePath.slice(0, slash);
    picked.push({ path: file.webkitRelativePath.slice(slash + 1), file });
  }
  return rootName === undefined ? undefined : { rootName, files: picked };
}
