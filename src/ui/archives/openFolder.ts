import type * as Comlink from 'comlink';
import type { ScanResult } from '../../core/archive/model';
import { resolveArchiveId } from '../../core/archive/archiveIdentity';
import { describeError } from '../../core/errors';
import type { AppWorkerApi, FolderSource } from '../../worker/api';
import { listArchives, saveArchive, type ArchiveRecord } from './archiveStore';

export type OpenOutcome =
  | {
      kind: 'opened';
      scan: ScanResult;
      archiveId: string;
      record?: ArchiveRecord;
    }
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

interface ArchiveIdentity {
  id: string;
  existing?: ArchiveRecord;
  /** False when the remembered archives could not be listed or compared with the folder. */
  verified: boolean;
}

const NEVER_SAME = () => Promise.resolve(false);

// Remembering is a convenience: a failing database must not block a readable folder.
async function identify(
  source: FolderSource,
  rootName: string,
): Promise<ArchiveIdentity> {
  let remembered: ArchiveRecord[];
  try {
    remembered = await listArchives();
  } catch {
    return {
      ...(await resolveArchiveId(rootName, [], NEVER_SAME)),
      verified: false,
    };
  }
  let verified = true;
  const compare = sameFolderAs(source, rootName);
  // An unverifiable folder gets an id of its own, so it can neither reach nor replace a stored one.
  const isSameFolder = async (record: ArchiveRecord) => {
    try {
      return await compare(record);
    } catch {
      verified = false;
      return false;
    }
  };
  const resolved = await resolveArchiveId(rootName, remembered, isSameFolder);
  return { ...resolved, verified };
}

async function tryRemember(
  source: FolderSource,
  { id, existing, verified }: ArchiveIdentity,
  rootName: string,
): Promise<ArchiveRecord | undefined> {
  if (!verified) return undefined;
  const record: ArchiveRecord = {
    id,
    rootName,
    ...handleToKeep(source, existing),
    lastOpenedAt: Date.now(),
  };
  try {
    await saveArchive(record);
    return record;
  } catch {
    return undefined;
  }
}

export async function openFolder(
  worker: Comlink.Remote<AppWorkerApi>,
  source: FolderSource,
): Promise<OpenOutcome> {
  try {
    const identity = await identify(source, rootNameOf(source));
    const scan = await worker.scanFolder(source, identity.id);
    if (scan.counts.mailboxes === 0) return { kind: 'no-archive', scan };
    return {
      kind: 'opened',
      scan,
      archiveId: identity.id,
      record: await tryRemember(source, identity, scan.rootName),
    };
  } catch (error) {
    return {
      kind: 'unreadable',
      rootName: rootNameOf(source),
      reason: describeError(error),
    };
  }
}
