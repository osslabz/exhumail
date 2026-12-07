import type { Locator, Page } from '@playwright/test';

type ControlRole = 'button' | 'checkbox' | 'searchbox' | 'textbox' | 'combobox';

/** The controls tests operate, each by the role and exact accessible name the app renders. */
export const CONTROLS = {
  openFolder: { role: 'button', name: 'Open folder' },
  closeArchive: { role: 'button', name: 'Close archive' },
  cancelIndex: { role: 'button', name: 'Cancel' },
  resumeIndex: { role: 'button', name: 'Resume indexing' },
  reindex: { role: 'button', name: 'Index again' },
  retryLocked: { role: 'button', name: 'Try again' },
  retryStart: { role: 'button', name: 'Try again' },
  reloadApp: { role: 'button', name: 'Reload' },
  toggleFolders: { role: 'button', name: 'Folder pane' },
  toggleReader: { role: 'button', name: 'Reading pane' },
  backToFolders: { role: 'button', name: 'Folders' },
  backToMessages: { role: 'button', name: 'Messages' },
  openShortcuts: { role: 'button', name: 'Keyboard shortcuts' },
  openIndexDetails: { role: 'button', name: 'Index details' },
  removeArchiveConfirm: { role: 'button', name: 'Remove' },
  folderMismatchAccept: { role: 'button', name: 'Use this folder' },
  openFolderAgain: { role: 'button', name: 'Open folder again' },
  search: { role: 'searchbox', name: 'Search mail' },
  advancedSearchToggle: { role: 'button', name: 'Search options' },
  advFrom: { role: 'textbox', name: 'From' },
  advTo: { role: 'textbox', name: 'To' },
  advSubject: { role: 'textbox', name: 'Subject' },
  advWords: { role: 'textbox', name: 'Has the words' },
  advExclude: { role: 'textbox', name: 'Does not have' },
  advDateFrom: { role: 'textbox', name: 'Date from' },
  advDateTo: { role: 'textbox', name: 'Date to' },
  advFolder: { role: 'combobox', name: 'Search in' },
  advAttachment: { role: 'checkbox', name: 'with attachments' },
  advFlagged: { role: 'checkbox', name: 'flagged' },
  advSearch: { role: 'button', name: 'Search' },
  advClear: { role: 'button', name: 'Clear' },
  searchAllFolders: { role: 'button', name: 'Search all folders' },
  clearScope: { role: 'button', name: 'Search all folders' },
  showDeleted: { role: 'checkbox', name: 'Show deleted' },
  // A sort header's name says what a click does, so each state has its own entry.
  sortDateOldestFirst: { role: 'button', name: 'Date, sort oldest first' },
  sortDateNewestFirst: { role: 'button', name: 'Date, sort newest first' },
  sortSenderAToZ: { role: 'button', name: 'From, sort A to Z' },
  sortSenderZToA: { role: 'button', name: 'From, sort Z to A' },
  sortSubjectAToZ: { role: 'button', name: 'Subject, sort A to Z' },
  sortSubjectZToA: { role: 'button', name: 'Subject, sort Z to A' },
  sortRelevance: { role: 'button', name: 'Relevance' },
  toggleSource: { role: 'button', name: 'Source' },
  downloadEml: { role: 'button', name: 'Download message' },
  loadRemoteImages: { role: 'button', name: 'Load remote images' },
} as const satisfies Record<string, { role: ControlRole; name: string }>;

export type ControlName = keyof typeof CONTROLS;

/** The control by role and exact accessible name, so a renamed or unnamed control fails the test. */
export function control(scope: Page | Locator, key: ControlName): Locator {
  const { role, name } = CONTROLS[key];
  return scope.getByRole(role, { name, exact: true });
}
