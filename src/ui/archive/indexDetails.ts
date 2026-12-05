import type { IndexReport } from '../../core/index/indexReport';

export interface IndexedFolderRow {
  /** The raw folder path, the key of the folder counts. */
  folderPath: string;
  /** The count the folder tree shows; undefined until the counts load. */
  messages: number | undefined;
  problems: number;
  /** True when every mailbox of the folder was read to its end. */
  complete: boolean;
}

/** One row per folder of the report, in report order, with the folder tree's count so both show the same number. */
export function indexedFolderRows(
  report: IndexReport,
  counts: ReadonlyMap<string, number> | undefined,
): IndexedFolderRow[] {
  const rows = new Map<string, IndexedFolderRow>();
  for (const { folderPath, issues, complete } of report.mailboxes) {
    const row = rows.get(folderPath) ?? {
      folderPath,
      messages:
        counts === undefined ? undefined : (counts.get(folderPath) ?? 0),
      problems: 0,
      complete: true,
    };
    rows.set(folderPath, {
      ...row,
      problems: issues.reduce((sum, { count }) => sum + count, row.problems),
      complete: row.complete && complete,
    });
  }
  return [...rows.values()];
}
