import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { ProbeReport } from '../src/probe/report.ts';
import {
  renderSupportTable,
  replaceBetweenMarkers,
  type ProbeRun,
} from './renderBrowserSupport.ts';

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
  return { engine: match[1], origin: match[2] as ProbeRun['origin'], report };
}

const probeFiles = readdirSync(PROBE_DIR)
  .filter((name) => name.endsWith('.json'))
  .map((name) => join(PROBE_DIR, name));
const runs = [...probeFiles, ...process.argv.slice(2)].map(readRun);

const doc = readFileSync(DOC_PATH, 'utf8');
writeFileSync(DOC_PATH, replaceBetweenMarkers(doc, renderSupportTable(runs)));
console.log(`Rendered ${runs.length} runs into ${DOC_PATH}`);
