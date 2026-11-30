import type { ScanCounts } from '../../../src/core/archive/model.ts';

export const counts = (overrides: Partial<ScanCounts> = {}): ScanCounts => ({
  files: 0,
  skippedByExtension: 0,
  sniffed: 0,
  unreadable: 0,
  mailboxes: 0,
  mailboxBytes: 0,
  indexOnlyFolders: 0,
  ...overrides,
});
