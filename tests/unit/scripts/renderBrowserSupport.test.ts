import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  CheckId,
  CheckResult,
  ProbeReport,
} from '../../../src/probe/report';
import {
  listProbeFiles,
  MissingMarkerError,
  replaceBetweenMarkers,
  renderSupportTable,
  type ProbeRun,
} from '../../../scripts/renderBrowserSupport';

const CHECK_IDS: CheckId[] = [
  'worker.module',
  'worker.blob',
  'wasm.instantiate',
  'idb.readWrite',
  'idb.storeDirectoryHandle',
  'api.showDirectoryPicker',
  'api.handlePermissions',
  'api.webkitdirectory',
  'api.webkitGetAsEntry',
  'opfs.mainThread',
  'opfs.syncAccessHandle',
  'sqlite.init',
  'sqlite.opfsSahpool',
  'sqlite.fts5Unicode61',
  'sqlite.fts5Trigram',
  'sqlite.contentlessDelete',
  'persist.reload',
  'storage.persist',
  'storage.estimate',
];

function run(
  engine: string,
  origin: 'http' | 'file',
  overrides: Partial<Record<CheckId, Partial<CheckResult>>> = {},
): ProbeRun {
  const checks: CheckResult[] = CHECK_IDS.map((id) => ({
    id,
    status: 'supported',
    detail: 'ok',
    ...overrides[id],
  }));
  const report: ProbeReport = {
    build: origin === 'http' ? 'hosted' : 'single',
    origin: origin === 'http' ? 'http://localhost:8088' : 'file://',
    userAgent: 'test',
    sqliteVersion: '3.54.1',
    checks,
    cspViolations: [],
  };
  return { engine, origin, report };
}

function bodyRows(table: string): string[] {
  return table
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .slice(2);
}

describe('renderSupportTable', () => {
  it('renders one row per CheckId plus version and CSP rows', () => {
    const rows = bodyRows(renderSupportTable([run('chromium', 'http')]));
    expect(rows).toHaveLength(19 + 2);
    expect(rows[0]).toContain('SQLite version');
    expect(rows[0]).toContain('3.54.1');
    expect(rows[1]).toContain('CSP violations');
    expect(rows.slice(2).map((row) => row.split('|')[1].trim())).toEqual(
      CHECK_IDS.map((id) => `\`${id}\``),
    );
  });

  it('orders columns by engine then origin', () => {
    const table = renderSupportTable([
      run('webkit', 'http'),
      run('chromium', 'http'),
      run('chromium', 'file'),
    ]);
    const header = table.split('\n').find((line) => line.startsWith('|'))!;
    expect(header.split('|').map((cell) => cell.trim())).toEqual([
      '',
      'Check',
      'chromium file',
      'chromium http',
      'webkit http',
      '',
    ]);
  });

  it('puts details of no/error cells in footnotes', () => {
    const table = renderSupportTable([
      run('firefox', 'file', {
        'opfs.mainThread': {
          status: 'unsupported',
          detail: 'no navigator.storage',
        },
        'sqlite.init': { status: 'error', detail: 'boom' },
      }),
    ]);
    const rows = bodyRows(table);
    const opfs = rows.find((row) => row.includes('opfs.mainThread'))!;
    const init = rows.find((row) => row.includes('sqlite.init'))!;
    expect(opfs).toMatch(/\| no \[1\] \|$/);
    expect(init).toMatch(/\| error \[2\] \|$/);
    expect(table).toContain(
      '1. firefox file, `opfs.mainThread`: no navigator.storage',
    );
    expect(table).toContain('2. firefox file, `sqlite.init`: boom');
    expect(table).not.toContain(': ok');
  });

  it('omits the colon for a footnote without detail', () => {
    const table = renderSupportTable([
      run('webkit', 'http', {
        'api.showDirectoryPicker': { status: 'unsupported', detail: '' },
      }),
    ]);
    expect(table).toMatch(/^1\. webkit http, `api.showDirectoryPicker`$/m);
  });

  it('lists CSP violations in the cell and a footnote', () => {
    const withViolation = run('chromium', 'http');
    withViolation.report.cspViolations = ['worker-src: blob:'];
    const table = renderSupportTable([withViolation]);
    expect(bodyRows(table)[1]).toMatch(/\| 1 \[1\] \|$/);
    expect(table).toContain(
      '1. chromium http, CSP violations: worker-src: blob:',
    );
  });
});

describe('replaceBetweenMarkers', () => {
  const start = '<!-- probe-results:start -->';
  const end = '<!-- probe-results:end -->';

  it('keeps text outside the markers byte-identical', () => {
    const before = 'head\r\n  text\n';
    const after = '\ntail  \n\n';
    const result = replaceBetweenMarkers(
      `${before}${start}\nold\n${end}${after}`,
      'new',
    );
    expect(result).toBe(`${before}${start}\nnew\n${end}${after}`);
  });

  it('replaces the block between the given markers', () => {
    const markers = { start: '<!-- a:start -->', end: '<!-- a:end -->' };
    const result = replaceBetweenMarkers(
      `${start}\nkeep\n${end}\n${markers.start}\nold\n${markers.end}\n`,
      'new',
      markers,
    );
    expect(result).toBe(
      `${start}\nkeep\n${end}\n${markers.start}\nnew\n${markers.end}\n`,
    );
  });

  it.each([
    ['start', `text\n${end}\n`],
    ['end', `${start}\ntext\n`],
  ])('throws MissingMarkerError when the %s marker is absent', (_, doc) => {
    expect(() => replaceBetweenMarkers(doc, 'x')).toThrow(MissingMarkerError);
  });
});

describe('listProbeFiles', () => {
  it('returns an empty list when the directory does not exist', () => {
    expect(listProbeFiles(join(tmpdir(), 'exhumail-no-such-dir'))).toEqual([]);
  });

  it('lists only the json files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'exhumail-probe-'));
    try {
      writeFileSync(join(dir, 'chromium-http.json'), '{}');
      writeFileSync(join(dir, 'notes.txt'), '');
      expect(listProbeFiles(dir)).toEqual([join(dir, 'chromium-http.json')]);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});
