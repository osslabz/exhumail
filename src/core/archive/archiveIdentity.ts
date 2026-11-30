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

export async function resolveArchiveId<R extends RememberedArchive>(
  rootName: string,
  remembered: readonly R[],
  isSameFolder: (record: R) => Promise<boolean>,
): Promise<{ id: string; existing?: R }> {
  const slug = archiveSlug(rootName);
  for (let suffix = 1; ; suffix++) {
    const id = suffix === 1 ? slug : `${slug}-${suffix}`;
    const record = remembered.find((r) => r.id === id);
    if (!record) return { id };
    if (await isSameFolder(record)) return { id, existing: record };
  }
}
