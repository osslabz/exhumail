export interface PaneLayout {
  foldersWidth: number;
  listWidth: number;
  foldersCollapsed: boolean;
  readerCollapsed: boolean;
}

export const DEFAULT_LAYOUT: PaneLayout = {
  foldersWidth: 240,
  listWidth: 520,
  foldersCollapsed: false,
  readerCollapsed: false,
};

export const FOLDERS_MIN = 160;
export const FOLDERS_MAX = 480;
export const LIST_MIN = 320;
export const READER_MIN = 360;
export const SPLITTER_WIDTH = 6;
export const KEY_STEP = 16;
export const LAYOUT_KEY = 'layout';

export type SplitterId = 'folders' | 'list';

export interface SplitterBounds {
  min: number;
  max: number;
  now: number;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);

export function parseLayout(raw: unknown): PaneLayout | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { foldersWidth, listWidth, foldersCollapsed, readerCollapsed } =
    raw as Record<string, unknown>;
  if (
    typeof foldersWidth !== 'number' ||
    typeof listWidth !== 'number' ||
    !Number.isFinite(foldersWidth) ||
    !Number.isFinite(listWidth) ||
    typeof foldersCollapsed !== 'boolean' ||
    typeof readerCollapsed !== 'boolean'
  ) {
    return undefined;
  }
  return {
    foldersWidth: clamp(foldersWidth, FOLDERS_MIN, FOLDERS_MAX),
    listWidth: Math.max(listWidth, LIST_MIN),
    foldersCollapsed,
    readerCollapsed,
  };
}

const visibleFoldersWidth = (layout: PaneLayout) =>
  layout.foldersCollapsed ? 0 : layout.foldersWidth;

export function splitterBounds(
  layout: PaneLayout,
  splitter: SplitterId,
  containerWidth: number,
): SplitterBounds {
  if (splitter === 'folders') {
    return {
      min: FOLDERS_MIN,
      max: FOLDERS_MAX,
      now: visibleFoldersWidth(layout),
    };
  }
  const max = Math.max(
    LIST_MIN,
    containerWidth -
      2 * SPLITTER_WIDTH -
      visibleFoldersWidth(layout) -
      READER_MIN,
  );
  return { min: LIST_MIN, max, now: clamp(layout.listWidth, LIST_MIN, max) };
}

export function resizePane(
  layout: PaneLayout,
  splitter: SplitterId,
  width: number,
  containerWidth: number,
): PaneLayout {
  const { min, max } = splitterBounds(layout, splitter, containerWidth);
  const clamped = clamp(width, min, max);
  return splitter === 'folders'
    ? { ...layout, foldersWidth: clamped }
    : { ...layout, listWidth: clamped };
}

export function keyResize(
  layout: PaneLayout,
  splitter: SplitterId,
  key: 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End',
  containerWidth: number,
): PaneLayout {
  const { min, max, now } = splitterBounds(layout, splitter, containerWidth);
  const widths = {
    ArrowLeft: now - KEY_STEP,
    ArrowRight: now + KEY_STEP,
    Home: min,
    End: max,
  };
  return resizePane(layout, splitter, widths[key], containerWidth);
}

export function toggleCollapsed(
  layout: PaneLayout,
  pane: 'folders' | 'reader',
): PaneLayout {
  return pane === 'folders'
    ? { ...layout, foldersCollapsed: !layout.foldersCollapsed }
    : { ...layout, readerCollapsed: !layout.readerCollapsed };
}

export function gridColumns(
  layout: PaneLayout,
  containerWidth: number,
): string {
  const folders = `${visibleFoldersWidth(layout)}px`;
  const splitter = `${SPLITTER_WIDTH}px`;
  if (layout.readerCollapsed) {
    return `${folders} ${splitter} minmax(${LIST_MIN}px, 1fr) ${splitter} 0px`;
  }
  const list = splitterBounds(layout, 'list', containerWidth).now;
  return `${folders} ${splitter} ${list}px ${splitter} minmax(${READER_MIN}px, 1fr)`;
}
