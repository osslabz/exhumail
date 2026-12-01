export const collapsedKey = (archiveId: string) => 'collapsed:' + archiveId;

export function parseCollapsed(raw: unknown): Set<string> {
  return Array.isArray(raw) && raw.every((path) => typeof path === 'string')
    ? new Set<string>(raw)
    : new Set<string>();
}
