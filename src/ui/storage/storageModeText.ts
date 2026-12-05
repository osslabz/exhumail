import type { StorageMode } from '../../worker/api';

const STORAGE_MODE_TEXTS: Record<StorageMode, string> = {
  'opfs-sahpool': 'Index saved in this browser',
  memory: 'Index kept until this page closes',
};

/** What the storage mode means for the user's index. */
export function describeStorageMode(mode: StorageMode): string {
  return STORAGE_MODE_TEXTS[mode];
}
