import { describe, expect, it, vi } from 'vitest';
import type {
  IndexedMailbox,
  IndexReport,
} from '../../../../src/core/index/indexReport.ts';
import type { IndexProgress } from '../../../../src/core/index/types.ts';
import {
  ANOTHER_RUN_REASON,
  IndexLifecycle,
  type IndexLifecycleWorker,
  type IndexView,
} from '../../../../src/ui/archive/indexLifecycle.ts';
import {
  WORKER_STOPPED,
  WorkerFailedError,
} from '../../../../src/ui/workerConnection.ts';
import type { IndexOutcome } from '../../../../src/worker/indexSession.ts';

const EMPTY_REPORT: IndexReport = { mailboxes: [] };

const sourceWithProblem: IndexedMailbox = {
  path: 'Inbox',
  format: 'mbox',
  size: 10,
  lastModified: 0,
  folderPath: 'Inbox',
  messages: 1,
  complete: true,
  issues: [{ kind: 'parse-error', count: 1 }],
};

const FINISHED: IndexOutcome = {
  kind: 'finished',
  summary: {
    status: 'completed',
    mailboxes: [],
    messagesRead: 0,
    messagesAdded: 0,
    bytesRead: 0,
  },
};

const CANCELED: IndexOutcome = {
  kind: 'finished',
  summary: { ...FINISHED.summary, status: 'canceled' },
};

function fakeWorker(
  overrides: Partial<IndexLifecycleWorker> = {},
): IndexLifecycleWorker {
  return {
    openIndex: () =>
      Promise.resolve({
        kind: 'opened',
        storage: 'opfs-sahpool',
        messageCount: 0,
      }),
    startIndex: () => Promise.resolve(FINISHED),
    cancelIndex: () => Promise.resolve(),
    getIndexReport: () => Promise.resolve(EMPTY_REPORT),
    ...overrides,
  };
}

function lifecycleFor(
  worker: IndexLifecycleWorker,
  existingOnly = false,
  reloadFolderCounts = () => Promise.resolve(),
) {
  const views: IndexView[] = [];
  const lifecycle = new IndexLifecycle(worker, {
    archiveId: 'mail',
    existingOnly,
    indexInMemoryConfirmed: () => false,
    progressIntervalMs: 0,
    reloadFolderCounts,
    onChange: (view) => views.push(view),
  });
  const last = () => views[views.length - 1];
  return { lifecycle, views, last };
}

describe('IndexLifecycle.open', () => {
  it('loads the report of an opened index', async () => {
    const { lifecycle, last } = lifecycleFor(fakeWorker());

    expect(await lifecycle.open()).toBe(true);

    expect(last()?.report).toEqual(EMPTY_REPORT);
  });

  it.each(['locked', 'newer-schema'] as const)('reports %s', async (kind) => {
    const outcome =
      kind === 'locked'
        ? ({ kind, reason: 'busy' } as const)
        : ({ kind, found: 9, supported: 1 } as const);
    const { lifecycle, last } = lifecycleFor(
      fakeWorker({ openIndex: () => Promise.resolve(outcome) }),
    );

    expect(await lifecycle.open()).toBe(false);

    expect(last()?.state).toEqual({ kind });
  });

  it('loads the report of its archive', async () => {
    const getIndexReport = vi.fn<IndexLifecycleWorker['getIndexReport']>(() =>
      Promise.resolve(EMPTY_REPORT),
    );
    const { lifecycle } = lifecycleFor(fakeWorker({ getIndexReport }));

    await lifecycle.open();

    expect(getIndexReport).toHaveBeenCalledExactlyOnceWith('mail');
  });

  it('opens an index that exists only when told so', async () => {
    const openIndex = vi.fn<IndexLifecycleWorker['openIndex']>(() =>
      Promise.resolve({ kind: 'missing' }),
    );
    const { lifecycle, last } = lifecycleFor(fakeWorker({ openIndex }), true);

    expect(await lifecycle.open()).toBe(false);

    expect(openIndex).toHaveBeenCalledExactlyOnceWith('mail', {
      existingOnly: true,
    });
    expect(last()?.state).toEqual({ kind: 'missing' });
  });

  it('still opens when the report cannot be loaded', async () => {
    const { lifecycle, last } = lifecycleFor(
      fakeWorker({
        getIndexReport: () => Promise.reject(new Error('unreadable')),
      }),
    );

    expect(await lifecycle.open()).toBe(true);

    expect(last()).toMatchObject({
      state: { kind: 'idle' },
      reportError: 'unreadable',
    });
  });

  it('fails when the index cannot be opened', async () => {
    const { lifecycle, last } = lifecycleFor(
      fakeWorker({ openIndex: () => Promise.reject(new Error('boom')) }),
    );

    expect(await lifecycle.open()).toBe(false);

    expect(last()?.state).toEqual({
      kind: 'open-failed',
      reason: 'boom',
    });
  });
});

describe('IndexLifecycle.run', () => {
  it('completes and keeps the report of the finished run', async () => {
    const { lifecycle, last } = lifecycleFor(fakeWorker());
    await lifecycle.open();

    await lifecycle.run();

    expect(last()).toMatchObject({
      state: { kind: 'complete' },
      report: EMPTY_REPORT,
    });
  });

  it('shows a terminal state only with the report of that run', async () => {
    const reports = [EMPTY_REPORT, { mailboxes: [sourceWithProblem] }];
    const { lifecycle, views } = lifecycleFor(
      fakeWorker({
        getIndexReport: () => Promise.resolve(reports.shift() ?? EMPTY_REPORT),
      }),
    );
    await lifecycle.open();

    await lifecycle.run();

    const complete = views.filter(({ state }) => state.kind === 'complete');
    expect(complete.length).toBeGreaterThan(0);
    for (const view of complete) {
      expect(view.report?.mailboxes).toEqual([sourceWithProblem]);
    }
  });

  it('shows a terminal state only after the folder counts reloaded', async () => {
    let countsReloaded = () => {};
    const reloadFolderCounts = vi.fn(
      () => new Promise<void>((resolve) => (countsReloaded = resolve)),
    );
    const { lifecycle, last } = lifecycleFor(
      fakeWorker(),
      false,
      reloadFolderCounts,
    );
    await lifecycle.open();

    const run = lifecycle.run();
    await vi.waitFor(() => expect(reloadFolderCounts).toHaveBeenCalledOnce());
    expect(last()).toMatchObject({
      state: { kind: 'running' },
      report: EMPTY_REPORT,
    });

    countsReloaded();
    await run;
    expect(last()?.state).toEqual({ kind: 'complete' });
  });

  it('reports a canceled run', async () => {
    const { lifecycle, last } = lifecycleFor(
      fakeWorker({ startIndex: () => Promise.resolve(CANCELED) }),
    );
    await lifecycle.open();

    await lifecycle.run();

    expect(last()?.state).toEqual({ kind: 'canceled' });
  });

  it('keeps write-failed when the report cannot be loaded afterwards', async () => {
    let reportCalls = 0;
    const { lifecycle, last } = lifecycleFor(
      fakeWorker({
        startIndex: () =>
          Promise.resolve({ kind: 'write-failed', reason: 'SQLITE_FULL' }),
        getIndexReport: () =>
          ++reportCalls === 1
            ? Promise.resolve(EMPTY_REPORT)
            : Promise.reject(new Error('disk full')),
      }),
    );
    await lifecycle.open();

    await lifecycle.run();

    expect(last()).toMatchObject({
      state: { kind: 'write-failed', reason: 'SQLITE_FULL' },
      report: EMPTY_REPORT,
      reportError: 'disk full',
    });
  });

  it('keeps complete when the report cannot be loaded afterwards', async () => {
    let reportCalls = 0;
    const { lifecycle, last } = lifecycleFor(
      fakeWorker({
        getIndexReport: () =>
          ++reportCalls === 1
            ? Promise.resolve(EMPTY_REPORT)
            : Promise.reject(new Error('unreadable')),
      }),
    );
    await lifecycle.open();

    await lifecycle.run();

    expect(last()).toMatchObject({
      state: { kind: 'complete' },
      reportError: 'unreadable',
    });
  });

  it('fails when the index run rejects', async () => {
    const { lifecycle, last } = lifecycleFor(
      fakeWorker({ startIndex: () => Promise.reject(new Error('boom')) }),
    );
    await lifecycle.open();

    await lifecycle.run();

    expect(last()?.state).toEqual({ kind: 'failed', reason: 'boom' });
  });

  it('reloads the folder counts after a run that rejects', async () => {
    const reloadFolderCounts = vi.fn(() => Promise.resolve());
    const { lifecycle } = lifecycleFor(
      fakeWorker({ startIndex: () => Promise.reject(new Error('boom')) }),
      false,
      reloadFolderCounts,
    );
    await lifecycle.open();

    await lifecycle.run();

    expect(reloadFolderCounts).toHaveBeenCalledOnce();
  });

  it('reloads no folder counts for a run the worker refused', async () => {
    const reloadFolderCounts = vi.fn(() => Promise.resolve());
    const { lifecycle } = lifecycleFor(
      fakeWorker({
        startIndex: () => Promise.resolve({ kind: 'already-running' }),
      }),
      false,
      reloadFolderCounts,
    );
    await lifecycle.open();

    await lifecycle.run();

    expect(reloadFolderCounts).not.toHaveBeenCalled();
  });

  it('starts a new run after a failed one', async () => {
    const startIndex = vi
      .fn<IndexLifecycleWorker['startIndex']>(() => Promise.resolve(FINISHED))
      .mockRejectedValueOnce(new Error('boom'));
    const { lifecycle, last } = lifecycleFor(fakeWorker({ startIndex }));
    await lifecycle.open();

    await lifecycle.run();
    expect(last()?.state).toEqual({ kind: 'failed', reason: 'boom' });

    await lifecycle.run();
    expect(last()?.state).toEqual({ kind: 'complete' });
    expect(startIndex).toHaveBeenCalledTimes(2);
  });

  it('asks for the memory confirmation the worker wants', async () => {
    const { lifecycle, last } = lifecycleFor(
      fakeWorker({
        startIndex: () =>
          Promise.resolve({
            kind: 'needs-memory-confirmation',
            mailboxBytes: 5,
          }),
      }),
    );
    await lifecycle.open();

    await lifecycle.run();

    expect(last()?.state).toEqual({ kind: 'needs-memory-confirmation' });
  });

  it('passes the memory confirmation to the worker', async () => {
    const startIndex = vi.fn<IndexLifecycleWorker['startIndex']>(() =>
      Promise.resolve(FINISHED),
    );
    const lifecycle = new IndexLifecycle(fakeWorker({ startIndex }), {
      archiveId: 'mail',
      indexInMemoryConfirmed: () => true,
      progressIntervalMs: 0,
      reloadFolderCounts: () => Promise.resolve(),
      onChange: () => undefined,
    });
    await lifecycle.open();

    await lifecycle.run();

    expect(startIndex.mock.calls[0]?.[0]).toEqual({
      indexInMemoryConfirmed: true,
    });
  });

  it('fails a run the worker refuses because another is going', async () => {
    const { lifecycle, last } = lifecycleFor(
      fakeWorker({
        startIndex: () => Promise.resolve({ kind: 'already-running' }),
      }),
    );
    await lifecycle.open();

    expect(await lifecycle.run()).toBe(false);

    expect(last()?.state).toEqual({
      kind: 'failed',
      reason: ANOTHER_RUN_REASON,
    });
  });

  it.each<[string, () => Promise<IndexOutcome>, boolean]>([
    ['a finished run', () => Promise.resolve(FINISHED), true],
    ['a canceled run', () => Promise.resolve(CANCELED), true],
    [
      'a failed write',
      () => Promise.resolve({ kind: 'write-failed', reason: 'SQLITE_FULL' }),
      true,
    ],
    [
      'a memory confirmation',
      () =>
        Promise.resolve({ kind: 'needs-memory-confirmation', mailboxBytes: 5 }),
      false,
    ],
    ['a rejection', () => Promise.reject(new Error('boom')), true],
  ])(
    'says whether the worker ran the index for %s',
    async (_, startIndex, ran) => {
      const { lifecycle } = lifecycleFor(fakeWorker({ startIndex }));
      await lifecycle.open();

      expect(await lifecycle.run()).toBe(ran);
    },
  );

  it('shows the progress the worker reports', async () => {
    const progress: IndexProgress = {
      mailbox: null,
      total: {
        mailboxesDone: 0,
        mailboxesTotal: 1,
        messages: 7,
        bytesRead: 1,
        bytesTotal: 2,
        errors: 0,
      },
      archive: {
        mailboxesDone: 0,
        mailboxesTotal: 1,
        messages: 7,
        bytesRead: 1,
        bytesTotal: 2,
      },
    };
    const { lifecycle, views } = lifecycleFor(
      fakeWorker({
        startIndex: (_options, onProgress) => {
          onProgress(progress);
          return Promise.resolve(FINISHED);
        },
      }),
    );
    await lifecycle.open();

    await lifecycle.run();

    expect(views.some((view) => view.progress === progress)).toBe(true);
  });

  it('starts one run at a time', async () => {
    let release!: () => void;
    const startIndex = vi.fn<IndexLifecycleWorker['startIndex']>(
      () =>
        new Promise((resolve) => {
          release = () => resolve(FINISHED);
        }),
    );
    const { lifecycle } = lifecycleFor(fakeWorker({ startIndex }));
    await lifecycle.open();

    const first = lifecycle.run();
    await lifecycle.run();
    release();
    await first;

    expect(startIndex).toHaveBeenCalledTimes(1);
  });

  it('says a run that returned early did not run', async () => {
    let release!: () => void;
    const { lifecycle } = lifecycleFor(
      fakeWorker({
        startIndex: () =>
          new Promise((resolve) => {
            release = () => resolve(FINISHED);
          }),
      }),
    );
    await lifecycle.open();

    const first = lifecycle.run();
    const second = await lifecycle.run();
    release();

    expect(second).toBe(false);
    expect(await first).toBe(true);
  });

  it('stays quiet once disposed, while the run winds down', async () => {
    let finish!: () => void;
    let reportCalls = 0;
    const { lifecycle, views } = lifecycleFor(
      fakeWorker({
        startIndex: () =>
          new Promise((resolve) => {
            finish = () => resolve(CANCELED);
          }),
        getIndexReport: () =>
          ++reportCalls === 1
            ? Promise.resolve(EMPTY_REPORT)
            : Promise.reject(new Error('No index is open')),
      }),
    );
    await lifecycle.open();
    const running = lifecycle.run();
    const shown = views.length;

    lifecycle.dispose();
    finish();
    await running;

    expect(views).toHaveLength(shown);
  });
});

describe('IndexLifecycle.cancel', () => {
  it('asks the worker to cancel the run', () => {
    const cancelIndex = vi.fn(() => Promise.resolve());
    const { lifecycle } = lifecycleFor(fakeWorker({ cancelIndex }));

    lifecycle.cancel();

    expect(cancelIndex).toHaveBeenCalledOnce();
  });

  it('leaves no unhandled rejection when the worker stopped', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const { lifecycle } = lifecycleFor(
        fakeWorker({
          cancelIndex: () =>
            Promise.reject(new WorkerFailedError(WORKER_STOPPED)),
        }),
      );

      lifecycle.cancel();
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off('unhandledRejection', unhandled);
    }

    expect(unhandled).not.toHaveBeenCalled();
  });
});
