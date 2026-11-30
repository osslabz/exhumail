import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LAYOUT,
  gridColumns,
  keyResize,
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

  it('reports a collapsed folder pane as 0 wide', () => {
    const collapsed = toggleCollapsed(DEFAULT_LAYOUT, 'folders');
    expect(splitterBounds(collapsed, 'folders', WIDTH).now).toBe(0);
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
  });
});
