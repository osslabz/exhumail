import { describe, expect, it } from 'vitest';
import {
  describeError,
  describeErrorForLog,
  EngineLoadError,
  FormatError,
  NO_ERROR_DETAILS,
} from '../../../src/core/errors.ts';

describe('describeError', () => {
  it('gives the message of an Error', () => {
    expect(describeError(new TypeError('x'))).toBe('x');
  });

  it('gives the message of a DOMException', () => {
    expect(describeError(new DOMException('gone', 'NotFoundError'))).toBe(
      'gone',
    );
  });

  it('gives a placeholder for an empty message', () => {
    expect(describeError(new DOMException('', 'AbortError'))).toBe(
      NO_ERROR_DETAILS,
    );
  });

  it('describes a non-Error value', () => {
    expect(describeError('boom')).toBe('boom');
  });

  it('describes undefined', () => {
    expect(describeError(undefined)).toBe('undefined');
  });

  it('describes a plain object as String does', () => {
    expect(describeError({ reason: 'boom' })).toBe('[object Object]');
  });

  it('gives a placeholder for a non-Error value that describes as empty', () => {
    expect(describeError('')).toBe(NO_ERROR_DETAILS);
  });
});

describe('describeErrorForLog', () => {
  it('names the class before the message', () => {
    expect(describeErrorForLog(new TypeError('x'))).toBe('TypeError: x');
    expect(describeErrorForLog(new DOMException('gone', 'NotFoundError'))).toBe(
      'NotFoundError: gone',
    );
  });

  it('names the class alone for an empty message', () => {
    expect(describeErrorForLog(new DOMException('', 'AbortError'))).toBe(
      'AbortError',
    );
  });

  it('names an ExhumailError after its subclass', () => {
    expect(describeErrorForLog(new FormatError('bad header'))).toBe(
      'FormatError: bad header',
    );
  });

  it('describes a non-Error value', () => {
    expect(describeErrorForLog('boom')).toBe('boom');
    expect(describeErrorForLog(undefined)).toBe('undefined');
    expect(describeErrorForLog({ reason: 'boom' })).toBe('[object Object]');
  });
});

describe('EngineLoadError', () => {
  it('keeps its name, which the page matches across the worker boundary', () => {
    expect(new EngineLoadError('x').name).toBe('EngineLoadError');
  });
});
