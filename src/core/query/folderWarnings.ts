import { foldCase } from '../foldCase';
import type { QueryAst, QueryWarning } from './ast';
import { folderMatchText } from './compileQuery';

const NO_WARNINGS: readonly QueryWarning[] = [];

/** One `unknown-folder` warning, token the value as typed, for each folder: term that no folder path contains. */
export function unknownFolderWarnings(
  ast: QueryAst,
  folderPaths: readonly string[],
): readonly QueryWarning[] {
  const folderValues = ast.clauses
    .flat()
    .flatMap(({ atom }) =>
      atom.kind === 'substring' && atom.field === 'folder' ? [atom.value] : [],
    );
  // The view asks on every change it publishes, and most queries have no folder term.
  if (folderValues.length === 0) return NO_WARNINGS;
  const foldedPaths = folderPaths.map(foldCase);
  return folderValues
    .filter((value) => {
      const text = folderMatchText(value);
      return !foldedPaths.some((path) => path.includes(text));
    })
    .map((value) => ({ kind: 'unknown-folder', token: value }));
}
