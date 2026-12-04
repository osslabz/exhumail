export type PersistentStorage = Pick<StorageManager, 'persist' | 'persisted'>;

const requests = new WeakMap<PersistentStorage, Promise<boolean>>();

// Firefox may never answer the prompt, so a failure only means the storage stays evictable.
async function request(storage: PersistentStorage): Promise<boolean> {
  try {
    return (await storage.persisted()) || (await storage.persist());
  } catch {
    return false;
  }
}

export function requestPersistenceOnce(
  storage: PersistentStorage | undefined,
): Promise<boolean> {
  if (storage === undefined) return Promise.resolve(false);
  let pending = requests.get(storage);
  if (pending === undefined) {
    pending = request(storage);
    requests.set(storage, pending);
  }
  return pending;
}
