export function indexedDbFailure(error: DOMException | null): Error {
  return error ?? new Error('IndexedDB request failed');
}

export function settleRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(indexedDbFailure(request.error));
  });
}
