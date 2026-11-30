export interface ReindexReport {
  path: string;
  prepareSourceSeconds: number;
  deleteFtsTriSeconds: number;
  totalSeconds: number;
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
