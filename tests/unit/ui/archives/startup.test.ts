import { describe, expect, it } from 'vitest';
import type { ArchiveRecord } from '../../../../src/ui/archives/archiveStore.ts';
import { chooseStartup } from '../../../../src/ui/archives/startup.ts';

type Query = () => Promise<PermissionState>;

function handleWith(queryPermission?: Query): FileSystemDirectoryHandle {
  return (queryPermission
    ? { queryPermission }
    : {}) as unknown as FileSystemDirectoryHandle;
}

function record(
  id: string,
  lastOpenedAt: number,
  handle?: FileSystemDirectoryHandle,
): ArchiveRecord {
  return { id, rootName: `Folder ${id}`, lastOpenedAt, handle };
}

const granted: Query = () => Promise.resolve('granted');

describe('chooseStartup', () => {
  it('starts on the start screen when nothing is remembered', async () => {
    expect(await chooseStartup([], null)).toEqual({ kind: 'start' });
  });

  it('opens the most recent archive when its permission is granted', async () => {
    const handle = handleWith(granted);
    const recent = record('recent', 2, handle);
    const choice = await chooseStartup(
      [recent, record('older', 1, handleWith(granted))],
      null,
    );
    expect(choice).toEqual({ kind: 'open', record: recent, handle });
  });

  it('stays on the start screen when permission needs a prompt', async () => {
    const handle = handleWith(() => Promise.resolve('prompt'));
    expect(await chooseStartup([record('a', 1, handle)], null)).toEqual({
      kind: 'start',
    });
  });

  it('stays on the start screen for a record without a handle', async () => {
    expect(await chooseStartup([record('a', 1)], null)).toEqual({
      kind: 'start',
    });
  });

  it('the archive param picks that archive over the most recent one', async () => {
    const handle = handleWith(granted);
    const older = record('older', 1, handle);
    const choice = await chooseStartup(
      [record('recent', 2, handleWith(granted)), older],
      'older',
    );
    expect(choice).toEqual({ kind: 'open', record: older, handle });
  });

  it('an unknown archive param gives an unknown-archive notice', async () => {
    expect(
      await chooseStartup([record('a', 1, handleWith(granted))], 'nope'),
    ).toEqual({
      kind: 'start',
      notice: { kind: 'unknown-archive', archiveId: 'nope' },
    });
  });

  it('a failing permission query gives an unreadable notice', async () => {
    const handle = handleWith(() =>
      Promise.reject(new DOMException('gone', 'NotFoundError')),
    );
    expect(await chooseStartup([record('a', 1, handle)], null)).toEqual({
      kind: 'start',
      notice: {
        kind: 'unreadable',
        rootName: 'Folder a',
        reason: 'NotFoundError: gone',
      },
    });
  });

  it('a handle without queryPermission counts as granted', async () => {
    const handle = handleWith();
    const only = record('a', 1, handle);
    expect(await chooseStartup([only], null)).toEqual({
      kind: 'open',
      record: only,
      handle,
    });
  });
});
