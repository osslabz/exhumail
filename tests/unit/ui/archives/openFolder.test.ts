import type * as Comlink from 'comlink';
import { describe, expect, it } from 'vitest';
import type { ScanResult } from '../../../../src/core/archive/model.ts';
import { openFolder } from '../../../../src/ui/archives/openFolder.ts';
import type { AppWorkerApi, FolderSource } from '../../../../src/worker/api.ts';
import { counts } from '../../helpers/counts.ts';

const source: FolderSource = { kind: 'files', rootName: 'mail', files: [] };

const scanWith = (mailboxes: number): ScanResult => ({
  rootName: 'mail',
  mailboxes: [],
  tree: { name: 'mail', path: '', mailboxes: [], children: [] },
  counts: counts({ mailboxes }),
});

const workerReturning = (
  scanFolder: AppWorkerApi['scanFolder'],
): Comlink.Remote<AppWorkerApi> =>
  ({ scanFolder }) as unknown as Comlink.Remote<AppWorkerApi>;

describe('openFolder', () => {
  it('opens a folder with mailboxes', async () => {
    const scan = scanWith(2);

    const outcome = await openFolder(
      workerReturning(() => Promise.resolve(scan)),
      source,
    );

    expect(outcome).toEqual({ kind: 'opened', scan });
  });

  it('reports no archive for a folder without mailboxes', async () => {
    const scan = scanWith(0);

    const outcome = await openFolder(
      workerReturning(() => Promise.resolve(scan)),
      source,
    );

    expect(outcome).toEqual({ kind: 'no-archive', scan });
  });

  it('reports a rejected scan as unreadable, named after the source', async () => {
    const outcome = await openFolder(
      workerReturning(() =>
        Promise.reject(new DOMException('denied', 'NotAllowedError')),
      ),
      source,
    );

    expect(outcome).toEqual({
      kind: 'unreadable',
      rootName: 'mail',
      reason: 'NotAllowedError: denied',
    });
  });

  it('names a handle source by the handle', async () => {
    const handle = { name: 'picked' } as FileSystemDirectoryHandle;

    const outcome = await openFolder(
      workerReturning(() => Promise.reject(new Error('gone'))),
      { kind: 'handle', handle },
    );

    expect(outcome).toMatchObject({ kind: 'unreadable', rootName: 'picked' });
  });
});
