import type * as Comlink from 'comlink';
import type { ScanResult } from '../../core/archive/model';
import { freeArchiveId } from '../../core/archive/archiveIdentity';
import {
  matchesFingerprint,
  updateFingerprint,
} from '../../core/archive/scanFingerprint';
import { describeError } from '../../core/errors';
import type { AppWorkerApi, FolderSource } from '../../worker/api';
import type { FolderMismatch } from '../folderAccess/folderMismatch';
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
  /** With `archiveId`: true when the folder is that archive's own, so the remembered sizes of mailboxes the scan cannot size carry over. */
  ownFolder?: boolean;
}

/** A folder with the archive's name that only its mailboxes tell apart from the archive's own. */
interface SameNamedFolder {
  record: ArchiveRecord;
  /** Asked after the scan when the folder holds other mailboxes: true binds it as another folder, false declines. */
  confirmDifferent: () => Promise<boolean>;
}

export const rootNameOf = (source: FolderSource): string =>
  source.kind === 'handle' ? source.handle.name : source.rootName;

// A pick of files carries no handle, so the one remembered for the same folder stays.
const handleToKeep = (source: FolderSource, sameStore?: ArchiveRecord) => {
  const handle = source.kind === 'handle' ? source.handle : sameStore?.handle;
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

const holdsMailboxesOf = ({ fingerprint }: ArchiveRecord, scan: ScanResult) =>
  // A record without a fingerprint has nothing to compare, so its name decides.
  fingerprint === undefined || matchesFingerprint(fingerprint, scan);

/** The same-named archive whose mailboxes the scanned folder still holds. */
function matchingArchive(
  candidates: readonly ArchiveRecord[],
  scan: ScanResult,
): ArchiveRecord | undefined {
  return candidates.find((record) => holdsMailboxesOf(record, scan));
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

export type ReopenOutcome =
  | OpenOutcome
  | { kind: 'declined'; scanned: false }
  /** The scan has replaced the folder the worker held for `record`, the archive it was picked for. */
  | { kind: 'declined'; scanned: true; record: ArchiveRecord };

/** What a reopen asks about a folder that may not be the archive's own. */
export type ReopenMismatch = Exclude<FolderMismatch, { kind: 'same-name' }>;

/** Whether the picked folder is the archive's own; undefined when only a scan of its mailboxes can tell. */
const isArchiveFolder = async (
  source: FolderSource,
  record: ArchiveRecord,
): Promise<boolean | undefined> => {
  if (source.kind === 'handle' && record.handle) {
    try {
      if (await source.handle.isSameEntry(record.handle)) return true;
    } catch {
      // A failed comparison proves nothing, so the name and the mailboxes decide.
    }
  }
  return rootNameOf(source) === record.rootName ? undefined : false;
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

export interface ReopenFolderOptions {
  archiveId: string;
  confirmDifferent: (mismatch: ReopenMismatch) => Promise<boolean>;
  /** Runs before the scan starts. */
  onBind?: () => void;
}

/**
 * Binds the picked folder to the archive that is open. A folder that isn't the archive's own
 * needs the user's yes, asked before the scan or, for a folder with the archive's name, after it
 * when its mailboxes are not the archive's.
 */
export async function reopenFolder(
  worker: Comlink.Remote<AppWorkerApi>,
  source: FolderSource,
  { archiveId, confirmDifferent, onBind }: ReopenFolderOptions,
): Promise<ReopenOutcome> {
  const record = await rememberedArchive(archiveId);
  const ownFolder = record ? await isArchiveFolder(source, record) : false;
  if (
    ownFolder === false &&
    !(await confirmDifferent({ kind: 'other-folder' }))
  ) {
    return { kind: 'declined', scanned: false };
  }
  onBind?.();
  return record && ownFolder === undefined
    ? openFolder(
        worker,
        source,
        { archiveId },
        {
          record,
          confirmDifferent: () => confirmDifferent({ kind: 'other-mailboxes' }),
        },
      )
    : openFolder(worker, source, { archiveId, ownFolder });
}

/** Scans the folder, settles which archive it is and remembers it as that archive. */
export function openFolder(
  worker: Comlink.Remote<AppWorkerApi>,
  source: FolderSource,
  options?: OpenFolderOptions,
): Promise<OpenOutcome>;
/** As above for a folder with the archive's name, which `sameNamed` compares after the scan. */
export function openFolder(
  worker: Comlink.Remote<AppWorkerApi>,
  source: FolderSource,
  options: OpenFolderOptions,
  sameNamed: SameNamedFolder,
): Promise<ReopenOutcome>;
export async function openFolder(
  worker: Comlink.Remote<AppWorkerApi>,
  source: FolderSource,
  { archiveId, confirmSameName, ownFolder }: OpenFolderOptions = {},
  sameNamed?: SameNamedFolder,
): Promise<ReopenOutcome> {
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
    const isSameNamedOwn =
      sameNamed !== undefined && holdsMailboxesOf(sameNamed.record, scan);
    if (sameNamed && !isSameNamedOwn && !(await sameNamed.confirmDifferent())) {
      return { kind: 'declined', scanned: true, record: sameNamed.record };
    }
    const identified = identity.existing ?? matchingArchive(candidates, scan);
    const existing =
      identified ??
      (await updatedArchive(candidates, rootName, confirmSameName));
    // Matches by handle or mailboxes are the same store; under a known id only its own folder is.
    const isSameStore =
      archiveId === undefined || ownFolder === true || isSameNamedOwn;
    // Only the same store keeps its handle and the remembered sizes of mailboxes this scan could not size.
    const sameStore = isSameStore ? identified : undefined;
    const kept = sameStore?.fingerprint ?? [];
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
            ...handleToKeep(source, sameStore),
            fingerprint: updateFingerprint(kept, scan),
            lastOpenedAt: Date.now(),
          })
        : undefined,
    };
  } catch (error) {
    return { kind: 'unreadable', rootName, reason: describeError(error) };
  }
}
