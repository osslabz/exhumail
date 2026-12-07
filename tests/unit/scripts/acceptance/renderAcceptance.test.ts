import { describe, expect, it } from 'vitest';
import { elementAt } from '../../../../src/core/indexedAccess';
import {
  parseAcceptanceResult,
  renderAcceptance,
  type AcceptanceResult,
} from '../../../../scripts/acceptance/renderAcceptance';

function result(overrides: Partial<AcceptanceResult>): AcceptanceResult {
  return {
    label: 'a',
    ranAt: '2026-12-01T10:00:00.000Z',
    browser: 'chromium 140.0',
    mailboxes: { app: 6, oracle: 6 },
    folders: 9,
    folderCounts: {
      app: 9,
      oracle: 9,
      compared: 18,
      mismatched: 0,
      withoutOracle: 0,
    },
    messages: {
      app: { live: 7, withDeleted: 8 },
      oracle: { live: 7, withDeleted: 8 },
    },
    problems: {},
    sample: { opened: 20, sourceViews: 9, errors: {} },
    reopen: { indexSeconds: 0.4, progressTexts: 0 },
    dedup: { checked: 7, mismatched: 0 },
    cspViolations: 0,
    pageErrors: 0,
    consoleErrors: 0,
    timings: {
      scanSeconds: 1.5,
      indexSeconds: 12,
      openP50Ms: 30,
      openP95Ms: 90,
      folderOpenP50Ms: 40,
      folderOpenP95Ms: 120,
      rowScrollP50Ms: 20,
      rowScrollP95Ms: 60,
    },
    ux: {
      queries: { 'has:attachment': 3, 'is:unread': 5 },
      advancedRoundTrip: true,
      dateSortOrdered: true,
      keyboardSteps: 5,
      lastRowReached: true,
      axeViolations: 0,
    },
    ...overrides,
  };
}

describe('renderAcceptance', () => {
  it('renders one row per archive, sorted by label', () => {
    const markdown = renderAcceptance([
      result({
        label: 'zeta',
        problems: { 'parse-failed': 2, 'stale-index': 1 },
        sample: { opened: 4, sourceViews: 2, errors: { read: 1 } },
        cspViolations: 1,
        ux: {
          queries: { 'is:flagged': 0 },
          advancedRoundTrip: false,
          dateSortOrdered: true,
          keyboardSteps: 3,
          lastRowReached: false,
          axeViolations: 2,
        },
      }),
      result({}),
    ]);

    expect(markdown).toBe(
      [
        '| Label | Ran at | Browser | Mailboxes (app/oracle) | Folders | Folder counts (folders app/oracle, compared, mismatched, no oracle) | Messages live/with deleted (app, oracle) | Problems | Sampled (opened, source views) | Sample errors | Copies checked/mismatched | CSP violations | Page errors | Console errors | Scan s | Index s | Reopen s | Reopen progress texts | Open p50/p95 ms | Folder open p50/p95 ms | Row scroll p50/p95 ms | Queries | Advanced round trip | Date sort | Keyboard steps | Last row reached | Axe violations |',
        '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
        '| a | 2026-12-01T10:00:00.000Z | chromium 140.0 | 6/6 | 9 | 9/9, 18, 0, 0 | 7/8, 7/8 | none | 20, 9 | none | 7/0 | 0 | 0 | 0 | 1.5 | 12 | 0.4 | 0 | 30/90 | 40/120 | 20/60 | `has:attachment=3` `is:unread=5` | yes | yes | 5 | yes | 0 |',
        '| zeta | 2026-12-01T10:00:00.000Z | chromium 140.0 | 6/6 | 9 | 9/9, 18, 0, 0 | 7/8, 7/8 | `parse-failed=2` `stale-index=1` | 4, 2 | `read=1` | 7/0 | 1 | 0 | 0 | 1.5 | 12 | 0.4 | 0 | 30/90 | 40/120 | 20/60 | `is:flagged=0` | no | yes | 3 | no | 2 |',
      ].join('\n'),
    );
  });

  it('renders the message totals, and an oracle without totals as n/a', () => {
    const lines = renderAcceptance([
      result({
        messages: {
          app: { live: 90, withDeleted: 95 },
          oracle: null,
        },
      }),
    ]).split('\n');
    const header = elementAt(lines, 0);
    const line = elementAt(lines, 2);

    const cells = (text: string) => text.split(' | ');
    const column = cells(header).indexOf(
      'Messages live/with deleted (app, oracle)',
    );
    expect(cells(line)[column]).toBe('90/95, n/a');
  });

  it('renders the reopen and copy columns', () => {
    const lines = renderAcceptance([
      result({
        reopen: { indexSeconds: 2.5, progressTexts: 3 },
        dedup: { checked: 40, mismatched: 2 },
      }),
    ]).split('\n');
    const header = elementAt(lines, 0);
    const line = elementAt(lines, 2);

    const cells = (text: string) => text.split(' | ');
    const column = (name: string) =>
      cells(header).findIndex((cell) => cell.replace('| ', '') === name);
    expect(cells(line)[column('Reopen s')]).toBe('2.5');
    expect(cells(line)[column('Reopen progress texts')]).toBe('3');
    expect(cells(line)[column('Copies checked/mismatched')]).toBe('40/2');
  });
});

describe('parseAcceptanceResult', () => {
  it('reads a result file', () => {
    const current = result({});

    expect(parseAcceptanceResult('a.json', JSON.stringify(current))).toEqual(
      current,
    );
  });

  it('names a file from before the message totals', () => {
    const older: Partial<AcceptanceResult> = result({});
    delete older.messages;

    expect(() =>
      parseAcceptanceResult('old.json', JSON.stringify(older)),
    ).toThrow('old.json predates the message totals; run that label again');
  });
});
