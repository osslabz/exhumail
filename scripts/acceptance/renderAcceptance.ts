export interface MessageTotals {
  live: number;
  withDeleted: number;
}

export interface AcceptanceResult {
  label: string;
  ranAt: string;
  browser: string;
  mailboxes: { app: number; oracle: number };
  folders: number;
  /** `app` and `oracle` count the folders each side lists; the rest sum both readings, deleted hidden and shown. */
  folderCounts: {
    app: number;
    oracle: number;
    compared: number;
    mismatched: number;
    withoutOracle: number;
  };
  /** Distinct messages, deleted hidden and shown; the oracle has none while a base it cannot follow exists. */
  messages: { app: MessageTotals; oracle: MessageTotals | null };
  problems: Record<string, number>;
  sample: {
    opened: number;
    sourceViews: number;
    errors: Record<string, number>;
  };
  /** Closing and reopening the same folder: the distinct progress texts of that run, each naming a mailbox it reads. */
  reopen: { indexSeconds: number; progressTexts: number };
  /** Rows marked `n copies` against the copies the reader lists. */
  dedup: { checked: number; mismatched: number };
  cspViolations: number;
  pageErrors: number;
  consoleErrors: number;
  timings: {
    scanSeconds: number;
    indexSeconds: number;
    openP50Ms: number;
    openP95Ms: number;
    folderOpenP50Ms: number;
    folderOpenP95Ms: number;
    rowScrollP50Ms: number;
    rowScrollP95Ms: number;
  };
  ux: {
    queries: Record<string, number>;
    advancedRoundTrip: boolean;
    dateSortOrdered: boolean;
    keyboardSteps: number;
    lastRowReached: boolean;
    axeViolations: number;
  };
}

/** `name` is the file's name; it holds a neutral label, never an archive's name. */
export function parseAcceptanceResult(
  name: string,
  text: string,
): AcceptanceResult {
  const result = JSON.parse(text) as Partial<AcceptanceResult>;
  if (result.messages === undefined) {
    throw new Error(
      `${name} predates the message totals; run that label again`,
    );
  }
  return result as AcceptanceResult;
}

// Operators only, never message content.
export const UX_QUERIES = [
  'has:attachment',
  'is:unread',
  'is:flagged',
  'after:2010',
  '-has:attachment',
] as const;

export const ACCEPTANCE_START = '<!-- acceptance-results:start -->';
export const ACCEPTANCE_END = '<!-- acceptance-results:end -->';

const COLUMNS: { header: string; cell: (r: AcceptanceResult) => string }[] = [
  { header: 'Label', cell: (r) => r.label },
  { header: 'Ran at', cell: (r) => r.ranAt },
  { header: 'Browser', cell: (r) => r.browser },
  {
    header: 'Mailboxes (app/oracle)',
    cell: (r) => `${r.mailboxes.app}/${r.mailboxes.oracle}`,
  },
  { header: 'Folders', cell: (r) => String(r.folders) },
  {
    header:
      'Folder counts (folders app/oracle, compared, mismatched, no oracle)',
    cell: ({ folderCounts: l }) =>
      `${l.app}/${l.oracle}, ${l.compared}, ${l.mismatched}, ${l.withoutOracle}`,
  },
  {
    header: 'Messages live/with deleted (app, oracle)',
    cell: ({ messages: { app, oracle } }) =>
      `${totals(app)}, ${oracle === null ? 'n/a' : totals(oracle)}`,
  },
  { header: 'Problems', cell: (r) => pairs(r.problems) },
  {
    header: 'Sampled (opened, source views)',
    cell: (r) => `${r.sample.opened}, ${r.sample.sourceViews}`,
  },
  { header: 'Sample errors', cell: (r) => pairs(r.sample.errors) },
  {
    header: 'Copies checked/mismatched',
    cell: ({ dedup }) => `${dedup.checked}/${dedup.mismatched}`,
  },
  { header: 'CSP violations', cell: (r) => String(r.cspViolations) },
  { header: 'Page errors', cell: (r) => String(r.pageErrors) },
  { header: 'Console errors', cell: (r) => String(r.consoleErrors) },
  { header: 'Scan s', cell: (r) => String(r.timings.scanSeconds) },
  { header: 'Index s', cell: (r) => String(r.timings.indexSeconds) },
  { header: 'Reopen s', cell: (r) => String(r.reopen.indexSeconds) },
  {
    header: 'Reopen progress texts',
    cell: (r) => String(r.reopen.progressTexts),
  },
  {
    header: 'Open p50/p95 ms',
    cell: ({ timings: t }) => `${t.openP50Ms}/${t.openP95Ms}`,
  },
  {
    header: 'Folder open p50/p95 ms',
    cell: ({ timings: t }) => `${t.folderOpenP50Ms}/${t.folderOpenP95Ms}`,
  },
  {
    header: 'Row scroll p50/p95 ms',
    cell: ({ timings: t }) => `${t.rowScrollP50Ms}/${t.rowScrollP95Ms}`,
  },
  { header: 'Queries', cell: (r) => pairs(r.ux.queries) },
  { header: 'Advanced round trip', cell: (r) => yesNo(r.ux.advancedRoundTrip) },
  { header: 'Date sort', cell: (r) => yesNo(r.ux.dateSortOrdered) },
  { header: 'Keyboard steps', cell: (r) => String(r.ux.keyboardSteps) },
  { header: 'Last row reached', cell: (r) => yesNo(r.ux.lastRowReached) },
  { header: 'Axe violations', cell: (r) => String(r.ux.axeViolations) },
];

function pairs(counts: Record<string, number>): string {
  const entries = Object.entries(counts);
  return entries.length === 0
    ? 'none'
    : entries.map(([name, count]) => `\`${name}=${count}\``).join(' ');
}

const totals = ({ live, withDeleted }: MessageTotals) =>
  `${live}/${withDeleted}`;

const yesNo = (value: boolean) => (value ? 'yes' : 'no');

const row = (cells: string[]) => `| ${cells.join(' | ')} |`;

export function renderAcceptance(results: readonly AcceptanceResult[]): string {
  const sorted = [...results].sort((a, b) => a.label.localeCompare(b.label));
  return [
    row(COLUMNS.map(({ header }) => header)),
    row(COLUMNS.map(() => '---')),
    ...sorted.map((result) => row(COLUMNS.map(({ cell }) => cell(result)))),
  ].join('\n');
}
