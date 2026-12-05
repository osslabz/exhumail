import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  indexedDbFailure,
  settleRequest,
} from '../../../src/core/indexedDbRequest';

const DATABASE_NAME = 'indexed-db-request-test';

describe('settleRequest', () => {
  let database: IDBDatabase;

  beforeEach(async () => {
    const opening = indexedDB.open(DATABASE_NAME, 1);
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore('items');
    };
    database = await settleRequest(opening);
  });

  afterEach(async () => {
    database.close();
    await settleRequest(indexedDB.deleteDatabase(DATABASE_NAME));
  });

  const items = () =>
    database.transaction('items', 'readwrite').objectStore('items');

  it('resolves to the result of a request that succeeds', async () => {
    const store = items();
    await settleRequest(store.put('value', 'key'));
    expect(await settleRequest(store.get('key'))).toBe('value');
  });

  it('rejects with the error of a request that fails', async () => {
    const store = items();
    await settleRequest(store.add('first', 'key'));
    await expect(
      settleRequest(store.add('second', 'key')),
    ).rejects.toMatchObject({ name: 'ConstraintError' });
  });
});

describe('indexedDbFailure', () => {
  it('keeps the error IndexedDB gave', () => {
    const error = new DOMException('quota', 'QuotaExceededError');
    expect(indexedDbFailure(error)).toBe(error);
  });

  it('names IndexedDB when it gave no error', () => {
    expect(indexedDbFailure(null)).toEqual(
      new Error('IndexedDB request failed'),
    );
  });
});
