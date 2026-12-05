import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  ACCEPTANCE_END,
  ACCEPTANCE_START,
  renderAcceptance,
  type AcceptanceResult,
} from './acceptance/renderAcceptance.ts';
import { replaceBetweenMarkers } from './markdown/replaceBetweenMarkers.ts';

const RESULTS_DIR = 'acceptance-results';
const DOC_PATH = join(RESULTS_DIR, 'acceptance.md');
const MARKERS = { start: ACCEPTANCE_START, end: ACCEPTANCE_END };

const files = existsSync(RESULTS_DIR)
  ? readdirSync(RESULTS_DIR).filter(
      (name) => name.endsWith('.json') && !name.endsWith('.mismatches.json'),
    )
  : [];
const results = files.map(
  (name) =>
    JSON.parse(
      readFileSync(join(RESULTS_DIR, name), 'utf8'),
    ) as AcceptanceResult,
);

mkdirSync(RESULTS_DIR, { recursive: true });
const doc = existsSync(DOC_PATH)
  ? readFileSync(DOC_PATH, 'utf8')
  : `# Acceptance results\n\n${ACCEPTANCE_START}\n${ACCEPTANCE_END}\n`;
writeFileSync(
  DOC_PATH,
  replaceBetweenMarkers(doc, renderAcceptance(results), MARKERS),
);
console.log(`Rendered ${results.length} results into ${DOC_PATH}`);
