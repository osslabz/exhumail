import { describe, expect, it } from 'vitest';
import { copiesAgree } from '../../../tests/acceptance/copies';

describe('copiesAgree', () => {
  it('accepts copies in different folders', () => {
    expect(copiesAgree('2 copies', 'In 2 folders', ['Inbox', 'Archiv'])).toBe(
      true,
    );
  });

  it('accepts copies in one folder', () => {
    expect(
      copiesAgree('2 copies', '2 copies in 1 folder', ['Inbox', 'Inbox']),
    ).toBe(true);
  });

  it('accepts copies spread over fewer folders than copies', () => {
    expect(
      copiesAgree('3 copies', '3 copies in 2 folders', [
        'Inbox',
        'Inbox',
        'Archiv',
      ]),
    ).toBe(true);
  });

  it('ignores the deleted suffix when counting folders', () => {
    expect(
      copiesAgree('2 copies', '2 copies in 1 folder', [
        'Inbox',
        'Inbox (deleted)',
      ]),
    ).toBe(true);
  });

  it('rejects a marker that differs from the number of buttons', () => {
    expect(copiesAgree('3 copies', 'In 2 folders', ['Inbox', 'Archiv'])).toBe(
      false,
    );
  });

  it('rejects a heading with the wrong numbers', () => {
    expect(copiesAgree('2 copies', 'In 3 folders', ['Inbox', 'Archiv'])).toBe(
      false,
    );
    expect(
      copiesAgree('2 copies', '2 copies in 2 folders', ['Inbox', 'Inbox']),
    ).toBe(false);
  });

  it('rejects a wrong plural and an unknown heading', () => {
    expect(
      copiesAgree('2 copies', '2 copies in 1 folders', ['Inbox', 'Inbox']),
    ).toBe(false);
    expect(copiesAgree('2 copies', 'Two copies', ['Inbox', 'Archiv'])).toBe(
      false,
    );
  });
});
