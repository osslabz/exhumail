const ARCHIVE_PARAM = 'archive';

export function readArchiveParam(url: URL): string | null {
  return url.searchParams.get(ARCHIVE_PARAM);
}

export function withArchiveParam(url: URL, archiveId: string | null): URL {
  const next = new URL(url);
  if (archiveId === null) next.searchParams.delete(ARCHIVE_PARAM);
  else next.searchParams.set(ARCHIVE_PARAM, archiveId);
  return next;
}
