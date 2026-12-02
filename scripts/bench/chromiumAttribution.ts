export interface ReindexReport {
  path: string;
  /** indexArchive over all sources, only the appended box changed. */
  totalSeconds: number;
  /** The box's reader pass plus messageContent and contentHash per message, nothing else. */
  readAndHashSeconds: number;
  parsedMessages: number;
  /** count(*) of fts_tri_docsize. */
  ftsTriRowsBefore: number;
  ftsTriRowsAfter: number;
}

/** What the Chromium run measured in a worker of its own, beyond the headline numbers. */
export interface ChromiumAttribution {
  indexing: {
    totalSeconds: number;
    readSeconds: number;
    parseSeconds: number;
    hashSeconds: number;
    writeSeconds: number;
    unattributedSeconds: number;
  };
  reindex: ReindexReport[];
}
