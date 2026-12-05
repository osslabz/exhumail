import type * as Comlink from 'comlink';
import type { ScanResult } from '../../core/archive/model';
import { freeArchiveId } from '../../core/archive/archiveIdentity';
import {
  matchesFingerprint,
  updateFingerprint,
} from '../../core/archive/scanFingerprint';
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

export interface OpenFolderOptions {
  /** The remembered archive the folder is opened for; no other archive is matched. */
  archiveId?: string;
  /** Asked when a remembered archive has the folder's name but other mailboxes: true updates that archive, false keeps both. Absent: keeps both. */
  confirmSameName?: (rootName: string) => Promise<boolean>;
  /** True when the user took a folder that isn't the archive's own, which may be another mail store. */
  otherFolder?: boolean;
}

export const rootNameOf = (source: FolderSource): string =>
  source.kind === 'handle' ? source.handle.name : source.rootName;

// A file-input reopen carries no handle, so the remembered one stays.
const handleToKeep = (source: FolderSource, existing?: ArchiveRecord) => {
  const handle = source.kind === 'handle' ? source.handle : existing?.handle;
  return handle && { handle };
};

/** What the remembered archives tell about a folder before it is scanned. */
interface ArchiveIdentity {
  /** Every remembered archive; none when they could not be listed. */
  remembered: readonly ArchiveRecord[];
  /** The archive the folder is opened for, or the one whose stored handle is this folder. */
  existing?: ArchiveRecord;
  /** The archives with the folder's name that it may be, most recently opened first. */
  candidates: readonly ArchiveRecord[];
  /** False when the remembered archives could not be listed or compared with the folder. */
  verified: boolean;
}

// Remembering is a convenience: a failing database must not block a readable folder.
async function identify(
  source: FolderSource,
  rootName: string,
  archiveId?: string,
): Promise<ArchiveIdentity> {
  let remembered: ArchiveRecord[];
  try {
    remembered = await listArchives();
  } catch {
    return { remembered: [], candidates: [], verified: false };
  }
  if (archiveId !== undefined) {
    const existing = remembered.find(({ id }) => id === archiveId);
    return { remembered, existing, candidates: [], verified: true };
  }
  const otherFolders = new Set<ArchiveRecord>();
  let verified = true;
  if (source.kind === 'handle') {
    for (const record of remembered) {
      if (!record.handle) continue;
      try {
        if (await source.handle.isSameEntry(record.handle)) {
          return {
            remembered,
            existing: record,
            candidates: [],
            verified: true,
          };
        }
        otherFolders.add(record);
      } catch {
        // An unverifiable folder gets an id of its own, so it can neither reach nor replace a stored one.
        if (record.rootName === rootName) verified = false;
      }
    }
  }
  const candidates = verified
    ? remembered.filter(
        (record) => record.rootName === rootName && !otherFolders.has(record),
      )
    : [];
  return { remembered, candidates, verified };
}

/** The same-named archive whose mailboxes the scanned folder still holds. */
function matchingArchive(
  candidates: readonly ArchiveRecord[],
  scan: ScanResult,
): ArchiveRecord | undefined {
  return candidates.find(
    ({ fingerprint }) =>
      // A record without a fingerprint has nothing to compare, so its name decides.
      fingerprint === undefined || matchesFingerprint(fingerprint, scan),
  );
}

/** The newest same-named archive once the user chose to update it from the folder; undefined keeps the folder apart. */
async function updatedArchive(
  candidates: readonly ArchiveRecord[],
  rootName: string,
  confirmSameName?: (rootName: string) => Promise<boolean>,
): Promise<ArchiveRecord | undefined> {
  const [newest] = candidates;
  return newest && (await confirmSameName?.(rootName)) ? newest : undefined;
}

async function tryRemember(
  record: ArchiveRecord,
): Promise<ArchiveRecord | undefined> {
  try {
    await saveArchive(record);
    return record;
  } catch {
    return undefined;
  }
}

export type ReopenOutcome = OpenOutcome | { kind: 'declined' };

const isArchiveFolder = async (
  source: FolderSource,
  record: ArchiveRecord,
): Promise<boolean> => {
  if (rootNameOf(source) === record.rootName) return true;
  if (source.kind !== 'handle' || !record.handle) return false;
  try {
    return await source.handle.isSameEntry(record.handle);
  } catch {
    return false;
  }
};

async function rememberedArchive(
  archiveId: string,
): Promise<ArchiveRecord | undefined> {
  try {
    return (await listArchives()).find(({ id }) => id === archiveId);
  } catch {
    return undefined;
  }
}

/**
 * Binds the picked folder to the archive that is open. A folder that isn't the archive's own
 * needs the user's yes first; `onBind` runs once the answer is yes and before the scan starts.
 */
export async function reopenFolder(
  worker: Comlink.Remote<AppWorkerApi>,
  source: FolderSource,
  archiveId: string,
  confirmDifferent: () => Promise<boolean>,
  onBind: () => void = () => undefined,
): Promise<ReopenOutcome> {
  const record = await rememberedArchive(archiveId);
  const isOwnFolder = record && (await isArchiveFolder(source, record));
  if (!isOwnFolder && !(await confirmDifferent())) return { kind: 'declined' };
  onBind();
  return openFolder(worker, source, { archiveId, otherFolder: !isOwnFolder });
}

/** Scans the folder, settles which archive it is and remembers it as that archive. */
export async function openFolder(
  worker: Comlink.Remote<AppWorkerApi>,
  source: FolderSource,
  { archiveId, confirmSameName, otherFolder }: OpenFolderOptions = {},
): Promise<OpenOutcome> {
  const rootName = rootNameOf(source);
  try {
    const identity = await identify(source, rootName, archiveId);
    const { remembered, candidates } = identity;
    const scannedAs =
      archiveId ??
      identity.existing?.id ??
      candidates[0]?.id ??
      freeArchiveId(rootName, remembered);
    const scan = await worker.scanFolder(source, scannedAs);
    if (scan.counts.mailboxes === 0) return { kind: 'no-archive', scan };
    const identified = identity.existing ?? matchingArchive(candidates, scan);
    const existing =
      identified ??
      (await updatedArchive(candidates, rootName, confirmSameName));
    // Only the same store keeps the remembered sizes of mailboxes this scan could not size.
    const kept =
      identified && !otherFolder ? (identified.fingerprint ?? []) : [];
    const id = archiveId ?? existing?.id ?? freeArchiveId(rootName, remembered);
    if (id !== scannedAs) await worker.assignScan(id);
    return {
      kind: 'opened',
      scan,
      archiveId: id,
      record: identity.verified
        ? await tryRemember({
            id,
            rootName: existing?.rootName ?? scan.rootName,
            ...handleToKeep(source, existing),
            fingerprint: updateFingerprint(kept, scan),
            lastOpenedAt: Date.now(),
          })
        : undefined,
    };
  } catch (error) {
    return { kind: 'unreadable', rootName, reason: describeError(error) };
  }
}
