import type { IndexState } from './indexState';

export type FolderUnavailable =
  { kind: 'no-permission' } | { kind: 'unreadable'; reason: string };

const INDEX_ONLY =
  'Messages are listed from the index. Open the folder again to read them.';
const NO_INDEX = 'Open the folder again to read the messages.';

const asSentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/** False for an index that did not open, so nothing is listed from it. */
export function listsFromIndex(state: IndexState): boolean {
  switch (state.kind) {
    case 'locked':
    case 'missing':
    case 'newer-schema':
    case 'open-failed':
      return false;
    default:
      return true;
  }
}

/** What the archive view says when the folder could not be read; it names the list only while the index is shown. */
export function describeFolderUnavailable(
  rootName: string,
  problem: FolderUnavailable,
  indexShown: boolean,
): string {
  const name = rootName.normalize('NFC');
  const next = indexShown ? INDEX_ONLY : NO_INDEX;
  switch (problem.kind) {
    case 'unreadable':
      return `${asSentence(`Exhumail can't read ${name}: ${problem.reason}`)} ${next}`;
    case 'no-permission':
      return `Exhumail has no permission to read ${name}. ${next}`;
  }
}
