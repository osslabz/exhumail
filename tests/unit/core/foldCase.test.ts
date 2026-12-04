import { expect, it } from 'vitest';
import { foldCaseAndDiacritics } from '../../../src/core/foldCase';

it('folds case, diacritics and final sigma', () => {
  expect(foldCaseAndDiacritics('ΟΔΟΣ Müller')).toBe('οδοσ muller');
});
