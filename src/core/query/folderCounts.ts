import type { Database } from '@sqlite.org/sqlite-wasm';
import { memberLocationCondition } from '../index/locationFlags';

export interface FolderCount {
  /** The raw `source.folder_path`, as `DetectedMailbox.folderPath`. */
  folderPath: string;
  messages: number;
}

export function listFolderCounts(
  db: Database,
  { includeDeleted }: { includeDeleted: boolean },
): FolderCount[] {
  const conditions = [
    memberLocationCondition('ml', 'm'),
    ...(includeDeleted ? [] : ['m.is_deleted = 0']),
  ];
  const rows = db.selectArrays(`
    SELECT s.folder_path, count(DISTINCT ml.message_id)
    FROM message_location ml
    JOIN source s ON s.id = ml.source_id
    JOIN message m ON m.id = ml.message_id
    WHERE ${conditions.join(' AND ')}
    GROUP BY s.folder_path
    ORDER BY s.folder_path`);
  return rows.map(([folderPath, messages]) => ({
    folderPath: folderPath as string,
    messages: messages as number,
  }));
}
