// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  currentFocusArea,
  focusAreaOf,
} from '../../../../src/ui/keyboard/focusArea.ts';

describe('focus area', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <input type="search" data-focus-area="search" />
      <div data-focus-area="text-field"><button type="button">Clear</button></div>
      <input id="loose-text" type="text" />
      <textarea></textarea>
      <select><option>One</option></select>
      <div id="editable" contenteditable="true"></div>
      <div id="not-editable" contenteditable="FALSE" tabindex="0"></div>
      <input id="loose-checkbox" type="checkbox" />
      <input id="loose-button" type="BUTTON" />
      <ul data-focus-area="tree">
        <li role="treeitem" tabindex="0">Inbox</li>
        <input type="text" />
      </ul>
      <div data-focus-area="list"><div role="option">A message</div></div>
      <section data-focus-area="reader">
        <button type="button">Load</button>
        <iframe title="Message"></iframe>
      </section>
    `;
  });

  it.each([
    ['the search input', '[data-focus-area="search"]', 'search'],
    [
      'a button in the search options',
      '[data-focus-area="text-field"] button',
      'text-field',
    ],
    ['a text input outside every area', '#loose-text', 'text-field'],
    ['a textarea', 'textarea', 'text-field'],
    ['a select', 'select', 'text-field'],
    ['an editable element', '#editable', 'text-field'],
    ['a checkbox outside every area', '#loose-checkbox', 'other'],
    ['an input of type BUTTON', '#loose-button', 'other'],
    ['an element whose editing is off', '#not-editable', 'other'],
    [
      'a text input inside the tree',
      '[data-focus-area="tree"] input',
      'text-field',
    ],
    ['a tree item', '[data-focus-area="tree"] [role="treeitem"]', 'tree'],
    ['a list row', '[data-focus-area="list"] [role="option"]', 'list'],
    ['a button in the reader', '[data-focus-area="reader"] button', 'reader'],
    ['the reader frame', '[data-focus-area="reader"] iframe', 'reader'],
    ['the body', 'body', 'other'],
  ] as const)('places %s', (_, selector, area) => {
    expect(focusAreaOf(document.querySelector(selector), false)).toBe(area);
  });

  it('is dialog while a modal dialog is open, wherever focus is', () => {
    expect(
      focusAreaOf(
        document.querySelector('[data-focus-area="list"] [role="option"]'),
        true,
      ),
    ).toBe('dialog');
  });

  it('is other without an active element', () => {
    expect(focusAreaOf(null, false)).toBe('other');
  });

  it('reads the active element of the document', () => {
    (
      document.querySelector('[data-focus-area="search"]') as HTMLElement
    ).focus();
    expect(currentFocusArea(document)).toBe('search');
  });
});
