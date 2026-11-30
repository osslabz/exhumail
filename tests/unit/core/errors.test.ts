import { describe, expect, it } from 'vitest';
import { describeError } from '../../../src/core/errors.ts';

describe('describeError', () => {
  it('describes an Error as name and message', () => {
    expect(describeError(new TypeError('x'))).toBe('TypeError: x');
  });

  it('describes a DOMException', () => {
    expect(describeError(new DOMException('gone', 'NotFoundError'))).toBe(
      'NotFoundError: gone',
    );
  });

  it('describes a non-Error value', () => {
    expect(describeError('boom')).toBe('boom');
  });
});
