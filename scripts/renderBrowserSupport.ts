import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ExhumailError } from '../src/core/errors.ts';
import {
  CHECK_IDS,
  type CheckResult,
  type CheckStatus,
  type ProbeReport,
} from '../src/probe/report.ts';

export interface ProbeRun {
  engine: string;
  origin: 'http' | 'file';
  report: ProbeReport;
}

export interface Markers {
  start: string;
  end: string;
}

export const PROBE_MARKERS: Markers = {
  start: '<!-- probe-results:start -->',
  end: '<!-- probe-results:end -->',
};

export function listProbeFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => join(dir, name));
}

export class MissingMarkerError extends ExhumailError {}

const STATUS_LABEL: Record<CheckStatus, string> = {
  supported: 'yes',
  unsupported: 'no',
  error: 'error',
};

function compareRuns(a: ProbeRun, b: ProbeRun): number {
  return a.engine.localeCompare(b.engine) || a.origin.localeCompare(b.origin);
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function renderSupportTable(runs: ProbeRun[]): string {
  const sorted = [...runs].sort(compareRuns);
  const footnotes: string[] = [];

  const footnoted = (label: string, source: string, detail: string): string => {
    const text = oneLine(detail);
    footnotes.push(text ? `${source}: ${text}` : source);
    return `${label} [${footnotes.length}]`;
  };

  const checkCell = (run: ProbeRun, id: CheckResult['id']): string => {
    const check = run.report.checks.find((candidate) => candidate.id === id);
    if (!check) return 'error';
    const label = STATUS_LABEL[check.status];
    return check.status === 'supported'
      ? label
      : footnoted(
          label,
          `${run.engine} ${run.origin}, \`${id}\``,
          check.detail,
        );
  };

  const cspCell = (run: ProbeRun): string => {
    const { cspViolations } = run.report;
    return cspViolations.length === 0
      ? '0'
      : footnoted(
          String(cspViolations.length),
          `${run.engine} ${run.origin}, CSP violations`,
          cspViolations.join('; '),
        );
  };

  const row = (label: string, cells: string[]): string =>
    `| ${[label, ...cells].join(' | ')} |`;

  const lines = [
    row(
      'Check',
      sorted.map((run) => `${run.engine} ${run.origin}`),
    ),
    row(
      '---',
      sorted.map(() => '---'),
    ),
    row(
      'SQLite version',
      sorted.map((run) => run.report.sqliteVersion ?? 'n/a'),
    ),
    row('CSP violations', sorted.map(cspCell)),
    ...CHECK_IDS.map((id) =>
      row(
        `\`${id}\``,
        sorted.map((run) => checkCell(run, id)),
      ),
    ),
  ];

  const notes = footnotes.map((note, index) => `${index + 1}. ${note}`);
  return [...lines, ...(notes.length > 0 ? ['', ...notes] : [])].join('\n');
}

export function replaceBetweenMarkers(
  doc: string,
  content: string,
  markers: Markers = PROBE_MARKERS,
): string {
  const start = doc.indexOf(markers.start);
  const end = doc.indexOf(markers.end);
  if (start === -1 || end === -1 || end < start) {
    throw new MissingMarkerError(
      `Expected ${markers.start} followed by ${markers.end}`,
    );
  }
  return `${doc.slice(0, start + markers.start.length)}\n${content}\n${doc.slice(end)}`;
}
