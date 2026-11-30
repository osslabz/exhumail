import type * as Comlink from 'comlink';
import type { ScanResult } from '../../core/archive/model';
import { resolveArchiveId } from '../../core/archive/archiveIdentity';
import { describeError } from '../../core/errors';
import type { AppWorkerApi, FolderSource } from '../../worker/api';
import { listArchives, saveArchive, type ArchiveRecord } from './archiveStore';

export type OpenOutcome =
  | { kind: 'opened'; scan: ScanResult; record?: ArchiveRecord }
  | { kind: 'no-archive'; scan: ScanResult }
  | { kind: 'unreadable'; rootName: string; reason: string };

export const rootNameOf = (source: FolderSource): string =>
  source.kind === 'handle' ? source.handle.name : source.rootName;

// Without a stored handle, only the folder name can tell two picks apart.
const sameFolderAs =
  (source: FolderSource, rootName: string) =>
  (record: ArchiveRecord): Promise<boolean> =>
    source.kind === 'handle' && record.handle
      ? source.handle.isSameEntry(record.handle)
      : Promise.resolve(record.rootName === rootName);

const handleToKeep = (source: FolderSource, existing?: ArchiveRecord) => {
  const handle = source.kind === 'handle' ? source.handle : existing?.handle;
  return handle && { handle };
};

async function remember(
  source: FolderSource,
  rootName: string,
): Promise<ArchiveRecord> {
  const { id, existing } = await resolveArchiveId(
    rootName,
    await listArchives(),
    sameFolderAs(source, rootName),
  );
  const record: ArchiveRecord = {
    id,
    rootName,
    ...handleToKeep(source, existing),
    lastOpenedAt: Date.now(),
  };
  await saveArchive(record);
  return record;
}

// Remembering is a convenience: a failing database must not block a readable folder.
async function tryRemember(
  source: FolderSource,
  rootName: string,
): Promise<ArchiveRecord | undefined> {
  try {
    return await remember(source, rootName);
  } catch {
    return undefined;
  }
}

export async function openFolder(
  worker: Comlink.Remote<AppWorkerApi>,
  source: FolderSource,
): Promise<OpenOutcome> {
  try {
    const scan = await worker.scanFolder(source, rootNameOf(source));
    if (scan.counts.mailboxes === 0) return { kind: 'no-archive', scan };
    return {
      kind: 'opened',
      scan,
      record: await tryRemember(source, scan.rootName),
    };
  } catch (error) {
    return {
      kind: 'unreadable',
      rootName: rootNameOf(source),
      reason: describeError(error),
    };
  }
}
