import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LAYOUT,
  gridColumns,
  keyResize,
  LAYOUT_MIN_WIDTH,
  parseLayout,
  resizePane,
  splitterBounds,
  toggleCollapsed,
} from '../../../../src/ui/layout/paneLayout.ts';

const WIDTH = 1600;

describe('paneLayout', () => {
  it('parses a stored layout and rejects anything else', () => {
    expect(parseLayout(DEFAULT_LAYOUT)).toEqual(DEFAULT_LAYOUT);
    expect(parseLayout({ ...DEFAULT_LAYOUT, foldersWidth: '240' })).toBe(
      undefined,
    );
    expect(parseLayout({ ...DEFAULT_LAYOUT, listWidth: Number.NaN })).toBe(
      undefined,
    );
    expect(parseLayout({ ...DEFAULT_LAYOUT, readerCollapsed: 0 })).toBe(
      undefined,
    );
    expect(parseLayout(null)).toBe(undefined);
    expect(parseLayout('layout')).toBe(undefined);
    expect(
      parseLayout({
        foldersWidth: 50,
        listWidth: 100,
        foldersCollapsed: false,
        readerCollapsed: false,
      }),
    ).toEqual({
      foldersWidth: 160,
      listWidth: 320,
      foldersCollapsed: false,
      readerCollapsed: false,
    });
    expect(
      parseLayout({ ...DEFAULT_LAYOUT, foldersWidth: 900 })?.foldersWidth,
    ).toBe(480);
  });

  it('clamps a dragged folder pane', () => {
    const folders = (width: number) =>
      resizePane(DEFAULT_LAYOUT, 'folders', width, WIDTH).foldersWidth;
    expect(folders(100)).toBe(160);
    expect(folders(700)).toBe(480);
    expect(folders(300)).toBe(300);
  });

  it('keeps room for the reading pane', () => {
    expect(resizePane(DEFAULT_LAYOUT, 'list', 2000, WIDTH).listWidth).toBe(988);
    expect(resizePane(DEFAULT_LAYOUT, 'list', 10, WIDTH).listWidth).toBe(320);
  });

  it('gives the list the folder pane width back while that pane is collapsed', () => {
    const collapsed = toggleCollapsed(DEFAULT_LAYOUT, 'folders');
    expect(splitterBounds(collapsed, 'list', WIDTH).max).toBe(1228);
  });

  it('never lets the list maximum fall below its minimum', () => {
    expect(splitterBounds(DEFAULT_LAYOUT, 'list', 500)).toEqual({
      min: 320,
      max: 320,
      now: 320,
    });
  });

  it('moves by 16 px and jumps with Home and End', () => {
    const key = (
      splitter: 'folders' | 'list',
      pressed: 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End',
    ) => keyResize(DEFAULT_LAYOUT, splitter, pressed, WIDTH);
    expect(key('folders', 'ArrowRight').foldersWidth).toBe(256);
    expect(key('folders', 'ArrowLeft').foldersWidth).toBe(224);
    expect(key('folders', 'Home').foldersWidth).toBe(160);
    expect(key('folders', 'End').foldersWidth).toBe(480);
    expect(key('list', 'ArrowRight').listWidth).toBe(536);
    expect(key('list', 'Home').listWidth).toBe(320);
    expect(key('list', 'End').listWidth).toBe(988);
  });

  it('reports the splitter bounds', () => {
    expect(splitterBounds(DEFAULT_LAYOUT, 'folders', WIDTH)).toEqual({
      min: 160,
      max: 480,
      now: 240,
    });
    expect(splitterBounds(DEFAULT_LAYOUT, 'list', WIDTH)).toEqual({
      min: 320,
      max: 988,
      now: 520,
    });
  });

  it('reports a collapsed folder pane as 0 wide within its range', () => {
    const collapsed = toggleCollapsed(DEFAULT_LAYOUT, 'folders');
    expect(splitterBounds(collapsed, 'folders', WIDTH)).toEqual({
      min: 0,
      max: 480,
      now: 0,
    });
  });

  it('keeps the stored folder width while the pane is collapsed', () => {
    const wide = resizePane(DEFAULT_LAYOUT, 'folders', 300, WIDTH);
    const collapsed = toggleCollapsed(wide, 'folders');
    for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End'] as const) {
      expect(keyResize(collapsed, 'folders', key, WIDTH)).toEqual(collapsed);
    }
    expect(resizePane(collapsed, 'folders', 100, WIDTH)).toEqual(collapsed);
    expect(
      toggleCollapsed(
        keyResize(collapsed, 'folders', 'ArrowRight', WIDTH),
        'folders',
      ).foldersWidth,
    ).toBe(300);
  });

  it('limits the folder pane so the list and the reading pane keep their minimums', () => {
    expect(splitterBounds(DEFAULT_LAYOUT, 'folders', 1000)).toEqual({
      min: 160,
      max: 308,
      now: 240,
    });
    expect(splitterBounds(DEFAULT_LAYOUT, 'folders', 900)).toEqual({
      min: 160,
      max: 208,
      now: 208,
    });
    expect(splitterBounds(DEFAULT_LAYOUT, 'folders', 600)).toEqual({
      min: 160,
      max: 160,
      now: 160,
    });
    expect(resizePane(DEFAULT_LAYOUT, 'folders', 480, 1000).foldersWidth).toBe(
      308,
    );
  });

  it('fits the minimum layout width to the sum of the pane minimums', () => {
    expect(LAYOUT_MIN_WIDTH).toBe(160 + 320 + 360 + 12);
    expect(gridColumns(DEFAULT_LAYOUT, LAYOUT_MIN_WIDTH)).toBe(
      '160px 6px 320px 6px minmax(360px, 1fr)',
    );
  });

  it('toggles collapsed panes without losing their width', () => {
    const collapsed = toggleCollapsed(DEFAULT_LAYOUT, 'folders');
    expect(collapsed).toEqual({
      ...DEFAULT_LAYOUT,
      foldersCollapsed: true,
      foldersWidth: 240,
    });
    expect(toggleCollapsed(collapsed, 'folders')).toEqual(DEFAULT_LAYOUT);
    expect(toggleCollapsed(DEFAULT_LAYOUT, 'reader').readerCollapsed).toBe(
      true,
    );
  });

  it('builds the grid columns', () => {
    expect(gridColumns(DEFAULT_LAYOUT, WIDTH)).toBe(
      '240px 6px 520px 6px minmax(360px, 1fr)',
    );
    expect(gridColumns(toggleCollapsed(DEFAULT_LAYOUT, 'folders'), WIDTH)).toBe(
      '0px 6px 520px 6px minmax(360px, 1fr)',
    );
    expect(gridColumns(toggleCollapsed(DEFAULT_LAYOUT, 'reader'), WIDTH)).toBe(
      '240px 6px minmax(320px, 1fr) 6px 0px',
    );
    expect(gridColumns(DEFAULT_LAYOUT, 1000)).toBe(
      '240px 6px 388px 6px minmax(360px, 1fr)',
    );
    expect(gridColumns(DEFAULT_LAYOUT, 900)).toBe(
      '208px 6px 320px 6px minmax(360px, 1fr)',
    );
  });
});
