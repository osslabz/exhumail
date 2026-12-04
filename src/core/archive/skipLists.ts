/** The file at the root of a Thunderbird or Postbox profile. */
export const PROFILE_MARKER = 'prefs.js';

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

/** True for a listed directory that sits beside a profile marker. */
export function isSkippedDirectory(
  name: string,
  siblingNames: ReadonlySet<string>,
): boolean {
  return SKIPPED_DIRECTORIES.has(name) && siblingNames.has(PROFILE_MARKER);
}
