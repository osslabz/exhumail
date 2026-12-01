import { describe, expect, it } from 'vitest';
import {
  commandFor,
  SHORTCUTS,
  type KeyInput,
} from '../../../../src/ui/keyboard/shortcuts.ts';

const k = (
  key: string,
  mods: Partial<Omit<KeyInput, 'key'>> = {},
): KeyInput => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe('keyboard shortcuts', () => {
  it('focuses search with / and Ctrl or Cmd+K', () => {
    expect(commandFor(k('/'), 'list')).toBe('focus-search');
    expect(commandFor(k('/'), 'tree')).toBe('focus-search');
    expect(commandFor(k('/'), 'reader')).toBe('focus-search');
    expect(commandFor(k('/'), 'other')).toBe('focus-search');
    expect(commandFor(k('k', { ctrlKey: true }), 'search')).toBe(
      'focus-search',
    );
    expect(commandFor(k('k', { metaKey: true }), 'text-field')).toBe(
      'focus-search',
    );
    expect(commandFor(k('k', { ctrlKey: true }), 'list')).toBe('focus-search');
    expect(commandFor(k('/'), 'search')).toBeUndefined();
  });

  it('moves through the list with j and k', () => {
    expect(commandFor(k('j'), 'list')).toBe('next-message');
    expect(commandFor(k('k'), 'list')).toBe('previous-message');
    for (const key of [
      'ArrowDown',
      'ArrowUp',
      'Home',
      'End',
      'PageDown',
      'PageUp',
    ]) {
      expect(commandFor(k(key), 'list')).toBeUndefined();
    }
    expect(commandFor(k('j'), 'reader')).toBe('next-message');
    expect(commandFor(k('k'), 'reader')).toBe('previous-message');
    expect(commandFor(k('ArrowDown'), 'reader')).toBeUndefined();
  });

  it('opens with Enter or o and goes back with Esc or u', () => {
    expect(commandFor(k('Enter'), 'list')).toBe('open-message');
    expect(commandFor(k('o'), 'list')).toBe('open-message');
    expect(commandFor(k('Escape'), 'reader')).toBe('back-to-list');
    expect(commandFor(k('u'), 'reader')).toBe('back-to-list');
    expect(commandFor(k('Escape'), 'list')).toBeUndefined();
    expect(commandFor(k('u'), 'list')).toBeUndefined();
    expect(commandFor(k('o'), 'reader')).toBeUndefined();
  });

  it('shows the sheet with ? outside text fields', () => {
    for (const area of ['tree', 'list', 'reader', 'other'] as const) {
      expect(commandFor(k('?', { shiftKey: true }), area)).toBe(
        'show-shortcuts',
      );
    }
  });

  it('moves through the list with j and k from other controls', () => {
    expect(commandFor(k('j'), 'other')).toBe('next-message');
    expect(commandFor(k('k'), 'other')).toBe('previous-message');
    for (const key of ['Enter', ' ', 'ArrowDown', 'o', 'u', 'Escape']) {
      expect(commandFor(k(key), 'other')).toBeUndefined();
    }
  });

  it('leaves the tree to its own keys', () => {
    expect(commandFor(k('j'), 'tree')).toBeUndefined();
    expect(commandFor(k('Enter'), 'tree')).toBeUndefined();
  });

  it('ignores single keys while typing', () => {
    for (const key of ['j', 'k', 'o', 'u', '?', '/', 'Enter', 'Escape']) {
      expect(commandFor(k(key), 'text-field')).toBeUndefined();
    }
    expect(commandFor(k('?'), 'search')).toBeUndefined();
    expect(commandFor(k('j'), 'search')).toBeUndefined();
  });

  it('ignores keys with modifiers', () => {
    expect(commandFor(k('j', { ctrlKey: true }), 'list')).toBeUndefined();
    expect(
      commandFor(k('K', { ctrlKey: true, shiftKey: true }), 'list'),
    ).toBeUndefined();
    expect(commandFor(k('k', { altKey: true }), 'list')).toBeUndefined();
    expect(
      commandFor(k('k', { metaKey: true, altKey: true }), 'list'),
    ).toBeUndefined();
    expect(commandFor(k('/', { metaKey: true }), 'list')).toBeUndefined();
  });

  it('does nothing while a dialog is open', () => {
    expect(commandFor(k('k', { ctrlKey: true }), 'dialog')).toBeUndefined();
    expect(commandFor(k('?'), 'dialog')).toBeUndefined();
    expect(commandFor(k('j'), 'dialog')).toBeUndefined();
  });

  it('lists the shortcuts the sheet shows', () => {
    expect(SHORTCUTS).toEqual([
      { keys: ['/', 'Ctrl+K', '⌘K'], description: 'Search mail' },
      { keys: ['↓', 'j'], description: 'Next message' },
      { keys: ['↑', 'k'], description: 'Previous message' },
      { keys: ['Home', 'End'], description: 'First or last message' },
      { keys: ['Enter', 'o'], description: 'Read the selected message' },
      { keys: ['Esc', 'u'], description: 'Back to the message list' },
      { keys: ['Tab'], description: 'Next pane' },
      { keys: ['?'], description: 'Show keyboard shortcuts' },
    ]);
  });
});
