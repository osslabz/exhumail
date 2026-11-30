import { describe, expect, it } from 'vitest';
import { classifyPoolFailure } from '../../../src/worker/storagePool.ts';

describe('classifyPoolFailure', () => {
  it('classifies NoModificationAllowedError as locked', () => {
    const error = new DOMException('held', 'NoModificationAllowedError');
    expect(classifyPoolFailure(error)).toEqual({
      mode: 'locked',
      reason: 'NoModificationAllowedError: held',
    });
  });

  it('classifies a NoModificationAllowedError in the cause chain as locked', () => {
    const error = new Error('outer', {
      cause: new DOMException('held', 'NoModificationAllowedError'),
    });
    expect(classifyPoolFailure(error)).toEqual({
      mode: 'locked',
      reason: 'Error: outer',
    });
  });

  it('classifies SecurityError as memory with its reason', () => {
    expect(classifyPoolFailure(new DOMException('x', 'SecurityError'))).toEqual(
      { mode: 'memory', reason: 'SecurityError: x' },
    );
  });

  it('classifies a missing-API error as memory', () => {
    expect(
      classifyPoolFailure(new Error('Missing required OPFS APIs.')),
    ).toEqual({ mode: 'memory', reason: 'Error: Missing required OPFS APIs.' });
  });
});
