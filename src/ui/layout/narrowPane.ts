import type { FocusArea } from '../keyboard/shortcuts';
import type { PaneLayout } from './paneLayout';

export type ArchivePane = 'folders' | 'list' | 'reader';

/** Below this width three panes starve the list, so one shows at a time; .98 covers a zoomed window a bit narrower. */
export const NARROW_LAYOUT_QUERY = '(max-width: 999.98px)';

export interface BackControl {
  label: 'Folders' | 'Messages';
  target: ArchivePane;
}

/** Where Back leads from the pane on screen; none from the folders. */
export function backControl(pane: ArchivePane): BackControl | undefined {
  if (pane === 'reader') return { label: 'Messages', target: 'list' };
  if (pane === 'list') return { label: 'Folders', target: 'folders' };
  return undefined;
}

/** Whether a pane is hidden: in the narrow layout every pane but the shown one, in the wide layout a collapsed one. */
export function paneHidden(
  pane: ArchivePane,
  layout: PaneLayout,
  shownPane: ArchivePane | undefined,
): boolean {
  if (shownPane !== undefined) return pane !== shownPane;
  if (pane === 'folders') return layout.foldersCollapsed;
  if (pane === 'reader') return layout.readerCollapsed;
  return false;
}

/** The pane to show when the window becomes narrow: the one holding focus, else the open message, else the list. */
export function narrowPaneOnEntry(
  area: FocusArea,
  messageShown: boolean,
): ArchivePane {
  if (area === 'tree') return 'folders';
  if (area === 'reader') return 'reader';
  if (area === 'other' || area === 'dialog') {
    return messageShown ? 'reader' : 'list';
  }
  return 'list';
}
