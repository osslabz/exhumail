/** Which stored sources could not be checked, as opposed to having left the archive. */
export interface TreeWalk {
  /** True for a path below a folder whose listing failed in the scan or in the index walk. */
  isUnlisted(path: string): boolean;
  /** True for a file the scan could not open or sniff. */
  isUnreadable(path: string): boolean;
}

/** The paths a walk could not check: the files it could not read and everything below the directories it could not list. */
export function treeWalkOf(
  unreadablePaths: readonly string[],
  unlistedPaths: readonly string[],
): TreeWalk {
  const unreadable = new Set(unreadablePaths);
  return {
    isUnreadable: (path) => unreadable.has(path),
    isUnlisted: (path) =>
      unlistedPaths.some((directory) => path.startsWith(`${directory}/`)),
  };
}
