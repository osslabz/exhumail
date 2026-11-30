import { describe, expect, it, vi } from 'vitest';
import { requestPersistenceOnce } from '../../../../src/ui/storage/persistence.ts';

const fakeStorage = (persisted: boolean) => ({
  persisted: vi.fn(() => Promise.resolve(persisted)),
  persist: vi.fn(() => Promise.resolve(true)),
});

describe('requestPersistenceOnce', () => {
  it('requests persistence once per storage manager', async () => {
    const first = fakeStorage(false);
    const second = fakeStorage(false);

    await requestPersistenceOnce(first);
    await requestPersistenceOnce(first);
    await requestPersistenceOnce(second);

    expect(first.persist).toHaveBeenCalledTimes(1);
    expect(second.persist).toHaveBeenCalledTimes(1);
  });

  it('shares the request between concurrent callers', async () => {
    const storage = fakeStorage(false);

    const results = await Promise.all([
      requestPersistenceOnce(storage),
      requestPersistenceOnce(storage),
    ]);

    expect(results).toEqual([true, true]);
    expect(storage.persist).toHaveBeenCalledTimes(1);
  });

  it('does not ask when storage is already persistent', async () => {
    const storage = fakeStorage(true);

    expect(await requestPersistenceOnce(storage)).toBe(true);
    expect(storage.persist).not.toHaveBeenCalled();
  });

  it('reports the answer of persist', async () => {
    const storage = fakeStorage(false);
    storage.persist.mockResolvedValue(false);

    expect(await requestPersistenceOnce(storage)).toBe(false);
  });

  it('is false without storage', async () => {
    expect(await requestPersistenceOnce(undefined)).toBe(false);
  });

  it('is false when the browser refuses to answer', async () => {
    const storage = fakeStorage(false);
    storage.persist.mockRejectedValue(new Error('denied'));

    expect(await requestPersistenceOnce(storage)).toBe(false);
  });
});
