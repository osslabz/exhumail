import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { capture } from '../src/core/indexedAccess.ts';
import type { ProbeReport } from '../src/probe/report.ts';
import {
  listProbeFiles,
  PROBE_MARKERS,
  renderSupportTable,
  type ProbeRun,
} from './browserSupport/renderBrowserSupport.ts';
import { replaceBetweenMarkers } from './markdown/replaceBetweenMarkers.ts';

const PROBE_DIR = 'test-results/probe';
const DOC_PATH = 'docs/browser-support.md';

// A probe file is a ProbeReport named `<engine>-<origin>.json`, e.g. `safari-macos-file.json`.
function readRun(path: string): ProbeRun {
  const match = /^(.+)-(http|file)\.json$/.exec(basename(path));
  if (!match) {
    throw new Error(
      `${path}: expected a file name like <engine>-<http|file>.json`,
    );
  }
  const report = JSON.parse(readFileSync(path, 'utf8')) as ProbeReport;
  return {
    engine: capture(match, 1),
    origin: capture(match, 2) as ProbeRun['origin'],
    report,
  };
}

const runs = [...listProbeFiles(PROBE_DIR), ...process.argv.slice(2)].map(
  readRun,
);

const doc = readFileSync(DOC_PATH, 'utf8');
writeFileSync(
  DOC_PATH,
  replaceBetweenMarkers(doc, renderSupportTable(runs), PROBE_MARKERS),
);
console.log(`Rendered ${runs.length} runs into ${DOC_PATH}`);
