// Classes only: the texts of these elements name the folder, so no failure message carries them.

/** What the app shows once it has scanned the folder it was given. */
export const OPEN_OUTCOMES = [
  'archive-name',
  'no-archive-result',
  'start-notice',
] as const;

/** What the app shows once an index run has stopped. */
export const INDEX_OUTCOMES = ['index-status', 'index-error'] as const;

export function openFailure(testId: string): string | undefined {
  switch (testId) {
    case 'archive-name':
      return undefined;
    case 'no-archive-result':
      return 'The app found no archive in the folder.';
    default:
      return 'The app showed a start notice instead of the archive.';
  }
}

export function indexFailure(testId: string, text: string): string | undefined {
  if (testId === 'index-error') return 'Indexing stopped with an error.';
  return text === 'Index complete.' ? undefined : 'Indexing was canceled.';
}
