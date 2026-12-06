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
  openShortcuts: { role: 'button', name: 'Keyboard shortcuts' },
  openIndexDetails: { role: 'button', name: 'Index details' },
  removeArchiveConfirm: { role: 'button', name: 'Remove' },
  folderMismatchAccept: { role: 'button', name: 'Use this folder' },
  openFolderAgain: { role: 'button', name: 'Open folder again' },
} as const satisfies Record<string, { role: ControlRole; name: string }>;

export type ControlName = keyof typeof CONTROLS;

/** The control by role and exact accessible name, so a renamed or unnamed control fails the test. */
export function control(scope: Page | Locator, key: ControlName): Locator {
  const { role, name } = CONTROLS[key];
  return scope.getByRole(role, { name, exact: true });
}
