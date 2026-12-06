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

/** The pane for the focus area on narrowing or a new selection; the reader only while a message is selected. */
export function narrowPaneToShow(
  area: FocusArea,
  messageSelected: boolean,
): ArchivePane {
  if (area === 'tree') return 'folders';
  // The reader screen without a message is a dead end, since messages are picked on the list.
  if (area === 'reader' || area === 'other' || area === 'dialog') {
    return messageSelected ? 'reader' : 'list';
  }
  return 'list';
}
