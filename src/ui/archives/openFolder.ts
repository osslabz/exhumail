import type * as Comlink from 'comlink';
import type { ScanResult } from '../../core/archive/model';
import { describeError } from '../../core/errors';
import type { AppWorkerApi, FolderSource } from '../../worker/api';

export type OpenOutcome =
  | { kind: 'opened'; scan: ScanResult }
  | { kind: 'no-archive'; scan: ScanResult }
  | { kind: 'unreadable'; rootName: string; reason: string };

export const rootNameOf = (source: FolderSource): string =>
  source.kind === 'handle' ? source.handle.name : source.rootName;

export async function openFolder(
  worker: Comlink.Remote<AppWorkerApi>,
  source: FolderSource,
): Promise<OpenOutcome> {
  try {
    const scan = await worker.scanFolder(source);
    return { kind: scan.counts.mailboxes > 0 ? 'opened' : 'no-archive', scan };
  } catch (error) {
    return {
      kind: 'unreadable',
      rootName: rootNameOf(source),
      reason: describeError(error),
    };
  }
}
