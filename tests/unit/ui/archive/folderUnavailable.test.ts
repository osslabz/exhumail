import { describe, expect, it } from 'vitest';
import {
  describeFolderUnavailable,
  listsFromIndex,
} from '../../../../src/ui/archive/folderUnavailable.ts';
import type { IndexState } from '../../../../src/ui/archive/indexState.ts';

describe('describeFolderUnavailable', () => {
  it('says the folder cannot be read and how to read the messages', () => {
    expect(
      describeFolderUnavailable(
        'mail',
        { kind: 'unreadable', reason: 'NotFoundError: gone' },
        true,
      ),
    ).toBe(
      'Exhumail cannot read mail: NotFoundError: gone. Messages are listed from the index. Open the folder again to read them.',
    );
  });

  it('keeps a reason that ends its own sentence', () => {
    for (const reason of ['It moved.', 'It moved!', 'Did it move?']) {
      expect(
        describeFolderUnavailable('mail', { kind: 'unreadable', reason }, true),
      ).toBe(
        `Exhumail cannot read mail: ${reason} Messages are listed from the index. Open the folder again to read them.`,
      );
    }
  });

  it('says it has no permission', () => {
    expect(
      describeFolderUnavailable('mail', { kind: 'no-permission' }, true),
    ).toBe(
      'Exhumail has no permission to read mail. Messages are listed from the index. Open the folder again to read them.',
    );
  });

  it('shows the folder name in NFC', () => {
    expect(
      describeFolderUnavailable('Ma\u0308rz', { kind: 'no-permission' }, true),
    ).toBe(
      'Exhumail has no permission to read M\u00e4rz. Messages are listed from the index. Open the folder again to read them.',
    );
  });

  it('claims no list when the index is not shown', () => {
    expect(
      describeFolderUnavailable(
        'mail',
        { kind: 'unreadable', reason: 'NotFoundError: gone' },
        false,
      ),
    ).toBe(
      'Exhumail cannot read mail: NotFoundError: gone. Open the folder again to read the messages.',
    );
    expect(
      describeFolderUnavailable('mail', { kind: 'no-permission' }, false),
    ).toBe(
      'Exhumail has no permission to read mail. Open the folder again to read the messages.',
    );
  });
});

describe('listsFromIndex', () => {
  it('lists while the index opens and once it is open', () => {
    expect(listsFromIndex({ kind: 'idle' })).toBe(true);
  });

  it('lists nothing from an index that did not open', () => {
    const notOpened: IndexState[] = [
      { kind: 'locked' },
      { kind: 'missing' },
      { kind: 'newer-schema' },
      { kind: 'open-failed', reason: 'broken' },
    ];
    for (const state of notOpened) expect(listsFromIndex(state)).toBe(false);
  });
});
