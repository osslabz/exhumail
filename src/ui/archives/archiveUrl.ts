const ARCHIVE_PARAM = 'archive';

/** The archive id of `#archive=<id>`, null for none or an empty one; an `archive` query parameter is ignored. */
export function readArchiveParam(url: URL): string | null {
  return new URLSearchParams(url.hash.slice(1)).get(ARCHIVE_PARAM) || null;
}

/** Writes `#archive=<id>` (or no fragment for null) and drops an `archive` query parameter. */
export function withArchiveParam(url: URL, archiveId: string | null): URL {
  const next = new URL(url);
  next.searchParams.delete(ARCHIVE_PARAM);
  next.hash =
    archiveId === null
      ? ''
      : new URLSearchParams({ [ARCHIVE_PARAM]: archiveId }).toString();
  return next;
}
