export const DEFAULT_MESSAGES = 100_000;
export const VARIANTS = ['node', 'chromium'] as const;
export type Variant = (typeof VARIANTS)[number];

export interface BenchOptions {
  messages: number;
  only?: Variant;
}

/** The documented table compares both variants on one archive, so only a full run at the default size replaces it. */
export function rewritesResultsTable({
  messages,
  only,
}: BenchOptions): boolean {
  return only === undefined && messages === DEFAULT_MESSAGES;
}
