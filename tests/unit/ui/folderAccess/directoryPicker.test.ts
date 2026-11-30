import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  pickDirectory,
  supportsDirectoryPicker,
} from '../../../../src/ui/folderAccess/directoryPicker.ts';

const handle = { kind: 'directory', name: 'Root' } as FileSystemDirectoryHandle;

describe('pickDirectory', () => {
  it('asks for read access', async () => {
    const showPicker = vi.fn().mockResolvedValue(handle);

    expect(await pickDirectory(showPicker)).toBe(handle);
    expect(showPicker).toHaveBeenCalledWith({ mode: 'read' });
  });

  it('returns undefined when the user cancels', async () => {
    const showPicker = vi
      .fn()
      .mockRejectedValue(new DOMException('aborted', 'AbortError'));

    expect(await pickDirectory(showPicker)).toBeUndefined();
  });

  it('rethrows other failures', async () => {
    const showPicker = vi
      .fn()
      .mockRejectedValue(new DOMException('blocked', 'SecurityError'));

    await expect(pickDirectory(showPicker)).rejects.toMatchObject({
      name: 'SecurityError',
    });
  });
});

describe('supportsDirectoryPicker', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is true when the window offers showDirectoryPicker', () => {
    vi.stubGlobal('window', { showDirectoryPicker: () => undefined });
    expect(supportsDirectoryPicker()).toBe(true);
  });

  it('is false when it does not', () => {
    vi.stubGlobal('window', {});
    expect(supportsDirectoryPicker()).toBe(false);
  });
});
