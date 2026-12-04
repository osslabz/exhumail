import type { FocusArea } from './shortcuts';

/** Marks the element whose descendants form a focus area; its value is a FocusArea. */
export const FOCUS_AREA_ATTRIBUTE = 'data-focus-area';

const NON_TEXT_INPUT_TYPES = [
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
];
const TEXT_ENTRY_CONTROLS = [
  `input${NON_TEXT_INPUT_TYPES.map((type) => `:not([type="${type}" i])`).join('')}`,
  'textarea',
  'select',
  '[contenteditable]:not([contenteditable="false" i])',
].join(', ');

/** Where `active` sits; an open modal dialog wins over everything. */
export function focusAreaOf(
  active: Element | null,
  modalOpen: boolean,
): FocusArea {
  if (modalOpen) return 'dialog';
  if (!active) return 'other';
  const inside = (area: FocusArea) =>
    active.closest(`[${FOCUS_AREA_ATTRIBUTE}="${area}"]`) !== null;
  if (inside('search')) return 'search';
  if (inside('text-field') || active.matches(TEXT_ENTRY_CONTROLS)) {
    return 'text-field';
  }
  if (inside('tree')) return 'tree';
  if (inside('list')) return 'list';
  if (inside('reader')) return 'reader';
  return 'other';
}

/** The focus area of the document's active element. */
export function currentFocusArea(document: Document): FocusArea {
  return focusAreaOf(
    document.activeElement,
    document.querySelector('dialog:modal') !== null,
  );
}
