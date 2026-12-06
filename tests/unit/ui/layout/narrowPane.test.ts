import { describe, expect, it } from 'vitest';
import {
  backControl,
  narrowPaneToShow,
  paneHidden,
} from '../../../../src/ui/layout/narrowPane.ts';
import { DEFAULT_LAYOUT } from '../../../../src/ui/layout/paneLayout.ts';

const WIDE = { ...DEFAULT_LAYOUT };
const COLLAPSED = {
  ...DEFAULT_LAYOUT,
  foldersCollapsed: true,
  readerCollapsed: true,
};

describe('narrowPane', () => {
  it.each([
    ['folders', WIDE, false],
    ['list', WIDE, false],
    ['reader', WIDE, false],
    ['folders', COLLAPSED, true],
    ['list', COLLAPSED, false],
    ['reader', COLLAPSED, true],
  ] as const)(
    'in the wide layout hides %s only when collapsed',
    (pane, layout, hidden) => {
      expect(paneHidden(pane, layout, undefined)).toBe(hidden);
    },
  );

  it.each(['folders', 'list', 'reader'] as const)(
    'in the narrow layout shows only %s, collapsed or not',
    (shown) => {
      for (const layout of [WIDE, COLLAPSED]) {
        for (const pane of ['folders', 'list', 'reader'] as const) {
          expect(paneHidden(pane, layout, shown)).toBe(pane !== shown);
        }
      }
    },
  );

  it('leads back from the message to the list and from the list to the folders', () => {
    expect(backControl('reader')).toEqual({
      label: 'Messages',
      target: 'list',
    });
    expect(backControl('list')).toEqual({
      label: 'Folders',
      target: 'folders',
    });
    expect(backControl('folders')).toBeUndefined();
  });

  it.each([
    ['tree', false, 'folders'],
    ['list', true, 'list'],
    ['search', true, 'list'],
    ['text-field', true, 'list'],
    ['reader', true, 'reader'],
    ['reader', false, 'list'],
    ['other', true, 'reader'],
    ['other', false, 'list'],
    ['dialog', true, 'reader'],
    ['dialog', false, 'list'],
  ] as const)(
    'shows the pane for focus in %s (message selected: %s)',
    (area, selected, pane) => {
      expect(narrowPaneToShow(area, selected)).toBe(pane);
    },
  );
});
