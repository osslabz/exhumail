export const SKIPPED_EXTENSIONS: ReadonlySet<string> = new Set([
  '.msf',
  '.dat',
  '.html',
  '.htm',
  '.rdf',
  '.sqlite',
  '.sqlite-journal',
  '.sqlite-wal',
  '.json',
  '.js',
  '.mab',
  '.zip',
  '.gz',
  '.db',
  '.ini',
  '.xml',
  '.log',
  '.txt',
  '.tbi',
  '.tbn',
  '.lz4',
  '.mozlz4',
  '.bak',
]);

export const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set([
  'Cache',
  'cache2',
  'startupCache',
  'OfflineCache',
  'crashes',
  'minidumps',
  'datareporting',
  'saved-telemetry-pings',
  'extensions',
  'storage',
]);

export function isSkippedFile(name: string): boolean {
  const dot = name.lastIndexOf('.');
  return dot >= 0 && SKIPPED_EXTENSIONS.has(name.slice(dot).toLowerCase());
}

export function isSkippedDirectory(name: string): boolean {
  return SKIPPED_DIRECTORIES.has(name);
}
