export type Command =
  | 'focus-search'
  | 'next-message'
  | 'previous-message'
  | 'open-message'
  | 'back-to-list'
  | 'show-shortcuts';

export type FocusArea =
  'search' | 'text-field' | 'tree' | 'list' | 'reader' | 'dialog' | 'other';

export interface KeyInput {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

export const SHORTCUTS: readonly {
  keys: readonly string[];
  description: string;
}[] = [
  { keys: ['/', 'Ctrl+K', '⌘K'], description: 'Search mail' },
  { keys: ['↓', 'j'], description: 'Next message' },
  { keys: ['↑', 'k'], description: 'Previous message' },
  { keys: ['Home', 'End'], description: 'First or last message' },
  { keys: ['Enter', 'o'], description: 'Read the selected message' },
  { keys: ['Esc', 'u'], description: 'Back to the message list' },
  { keys: ['Tab'], description: 'Next pane' },
  { keys: ['?'], description: 'Show keyboard shortcuts' },
];

/** The reading pane follows the selection after this long without movement. */
export const READER_SELECT_DELAY_MS = 100;

// Enter, Space and the arrows keep their native meaning on a button, checkbox or range.
const OTHER_KEYS: Readonly<Record<string, Command>> = {
  j: 'next-message',
  k: 'previous-message',
};

const SINGLE_KEYS: Partial<
  Record<FocusArea, Readonly<Record<string, Command>>>
> = {
  list: {
    j: 'next-message',
    k: 'previous-message',
    Enter: 'open-message',
    o: 'open-message',
  },
  other: OTHER_KEYS,
  reader: {
    j: 'next-message',
    k: 'previous-message',
    Escape: 'back-to-list',
    u: 'back-to-list',
  },
};

const GLOBAL_KEYS: Readonly<Record<string, Command>> = {
  '/': 'focus-search',
  '?': 'show-shortcuts',
};

/** The command a key press means where focus is, or undefined to leave the key alone. */
export function commandFor(
  input: KeyInput,
  area: FocusArea,
): Command | undefined {
  if (area === 'dialog') return undefined;
  const { key, ctrlKey, metaKey, altKey, shiftKey } = input;
  if (key.toLowerCase() === 'k' && (ctrlKey || metaKey) && !altKey) {
    return shiftKey ? undefined : 'focus-search';
  }
  if (ctrlKey || metaKey || altKey) return undefined;
  if (area === 'search' || area === 'text-field') return undefined;
  return SINGLE_KEYS[area]?.[key] ?? GLOBAL_KEYS[key];
}
