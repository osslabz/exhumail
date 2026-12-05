const MAX_SLUG_LENGTH = 48;
const FALLBACK_SLUG = 'archive';

export interface RememberedArchive {
  id: string;
  rootName: string;
}

export function archiveSlug(rootName: string): string {
  const slug = rootName
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-$/, '');
  return slug || FALLBACK_SLUG;
}

/** The first of `slug`, `slug-2`, `slug-3`, … that no remembered archive uses. */
export function freeArchiveId(
  rootName: string,
  remembered: readonly RememberedArchive[],
): string {
  const slug = archiveSlug(rootName);
  const used = new Set(remembered.map(({ id }) => id));
  for (let suffix = 1; ; suffix++) {
    const id = suffix === 1 ? slug : `${slug}-${suffix}`;
    if (!used.has(id)) return id;
  }
}
