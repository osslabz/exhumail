import { describeError } from '../../core/errors.ts';
import type { ArchiveRecord } from './archiveStore.ts';

export type StartupNotice = { kind: 'unknown-archive'; archiveId: string };

export type StartupChoice =
  | { kind: 'open'; record: ArchiveRecord; handle: FileSystemDirectoryHandle }
  /** The permission query failed: the folder is gone or its handle broken. */
  | { kind: 'folder-unavailable'; record: ArchiveRecord; reason: string }
  | { kind: 'start'; notice?: StartupNotice };

export async function chooseStartup(
  records: readonly ArchiveRecord[],
  archiveParam: string | null,
): Promise<StartupChoice> {
  const record =
    archiveParam === null
      ? records[0]
      : records.find((r) => r.id === archiveParam);
  if (archiveParam !== null && !record) {
    return {
      kind: 'start',
      notice: { kind: 'unknown-archive', archiveId: archiveParam },
    };
  }
  const handle = record?.handle;
  if (!record || !handle) return { kind: 'start' };
  try {
    const permission =
      (await handle.queryPermission?.({ mode: 'read' })) ?? 'granted';
    return permission === 'granted'
      ? { kind: 'open', record, handle }
      : { kind: 'start' };
  } catch (error) {
    return {
      kind: 'folder-unavailable',
      record,
      reason: describeError(error),
    };
  }
}
