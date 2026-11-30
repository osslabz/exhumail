import { IndexStore } from '../../src/core/index/indexStore.ts';
import type { MailboxFormat } from '../../src/core/archive/model.ts';
import type { MailboxReader } from '../../src/core/readers/types.ts';

export class Stopwatch {
  seconds = 0;

  async time<T>(work: () => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      return await work();
    } finally {
      this.add(performance.now() - start);
    }
  }

  add(milliseconds: number): void {
    this.seconds += milliseconds / 1000;
  }
}

export async function* timedIteration<T>(
  iterable: AsyncIterable<T>,
  watch: Stopwatch,
): AsyncGenerator<T> {
  const iterator = iterable[Symbol.asyncIterator]();
  try {
    for (;;) {
      const next = await watch.time(() => iterator.next());
      if (next.done === true) return;
      yield next.value;
    }
  } finally {
    await iterator.return?.();
  }
}

export function timedReaders(
  readers: Readonly<Record<MailboxFormat, MailboxReader>>,
  watch: Stopwatch,
): Record<MailboxFormat, MailboxReader> {
  return {
    mbox: timedReader(readers.mbox, watch),
    tbb: timedReader(readers.tbb, watch),
  };
}

export function timedReader(
  reader: MailboxReader,
  watch: Stopwatch,
): MailboxReader {
  return {
    format: reader.format,
    read: (source, options) =>
      timedIteration(reader.read(source, options), watch),
  };
}

type TimedStoreMethod = 'writeBatch' | 'prepareSource';

/** The indexer creates its own IndexStore, so the one wrapper goes on the prototype. Returns the undo. */
export function timeStoreMethod(
  name: TimedStoreMethod,
  watch: Stopwatch,
): () => void {
  const original = Object.getOwnPropertyDescriptor(IndexStore.prototype, name)!
    .value as (this: IndexStore, ...args: unknown[]) => unknown;
  Object.defineProperty(IndexStore.prototype, name, {
    configurable: true,
    writable: true,
    value: function (this: IndexStore, ...args: unknown[]) {
      const start = performance.now();
      try {
        return original.apply(this, args);
      } finally {
        watch.add(performance.now() - start);
      }
    },
  });
  return () => {
    Object.defineProperty(IndexStore.prototype, name, {
      configurable: true,
      writable: true,
      value: original,
    });
  };
}
