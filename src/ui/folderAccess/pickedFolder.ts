import type { PickedFolder } from '../../worker/api';

/** Splits the root folder off each `webkitRelativePath`, so paths match the directory handle tree. */
export function pickedFolderFromFiles(
  files: ArrayLike<File>,
): PickedFolder | undefined {
  if (files.length === 0) return undefined;
  const picked = Array.from(files, (file) => {
    const [rootName = '', ...rest] = file.webkitRelativePath.split('/');
    return { rootName, path: rest.join('/'), file };
  });
  return {
    rootName: picked[0].rootName,
    files: picked.map(({ path, file }) => ({ path, file })),
  };
}
