import { AxeBuilder } from '@axe-core/playwright';
import {
  chromium,
  expect,
  test as base,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { percentile } from '../../scripts/bench/benchQueries';
import {
  UX_QUERIES,
  type AcceptanceResult,
} from '../../scripts/acceptance/renderAcceptance';
import {
  scrollGeometry,
  scrollTopForRow,
} from '../../src/ui/list/scrollGeometry';
import { openIndexDetails } from '../e2e/archiveFixtures';
import { collectCspViolations } from '../e2e/cspViolations';
import { copiesAgree } from './copies';
import { isOldestFirst } from './dateOrder';
import { countArchive, type OracleMailbox } from './oracle';

const RESULTS_DIR = 'acceptance-results';
const PROGRESS_INTERVAL_MS = 30_000;
const KEY_STEPS = 5;
const DATE_ROWS = 10;
const BOUNDED_MS = 5000;
const OUTCOME_TIMEOUT_MS = 5 * 60 * 1000;

// Chromium keeps OPFS in memory in Playwright's default context, which is too slow and too big for real archives.
const test = base.extend<{ page: Page }>({
  page: async (
    { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch },
    use,
    testInfo,
  ) => {
    // Inside the output directory, so `npm run acceptance` and the next run both delete what a killed run leaves.
    const profile = testInfo.outputPath('browser-profile');
    console.log(`Browser profile: ${profile}`);
    let context: BrowserContext | undefined;
    try {
      context = await chromium.launchPersistentContext(profile, {
        viewport,
        userAgent,
        deviceScaleFactor,
        isMobile,
        hasTouch,
      });
      await context.addInitScript(installListAnswers);
      await use(await context.newPage());
    } finally {
      await context?.close();
      rmSync(profile, { recursive: true, force: true });
    }
  },
});

test.use({ viewport: { width: 1600, height: 900 } });

interface Env {
  archive: string;
  label: string;
}

function readEnv(): Env {
  const archive = process.env.EXHUMAIL_ARCHIVE;
  const label = process.env.EXHUMAIL_ACCEPTANCE_LABEL;
  if (!archive?.startsWith('/')) {
    throw new Error('EXHUMAIL_ARCHIVE must be an absolute folder path');
  }
  if (!label || !/^[a-z0-9-]+$/.test(label)) {
    throw new Error('EXHUMAIL_ACCEPTANCE_LABEL must match [a-z0-9-]+');
  }
  return { archive, label };
}

const seconds = (ms: number) => Math.round(ms / 100) / 10;

const digits = (text: string | null) =>
  Number(/\d[\d.,]*/.exec(text ?? '0')?.[0].replace(/\D/g, '') ?? 0);

const percentiles = (samples: number[], p: number) =>
  samples.length === 0 ? 0 : Math.round(percentile(samples, p));

interface SourceRow {
  path: string;
  messages: number;
  complete: boolean;
}

async function readSources(page: Page): Promise<SourceRow[]> {
  return page.getByTestId('index-source').evaluateAll((rows) =>
    rows.map((row) => ({
      path: (row as HTMLElement).dataset.path ?? '',
      messages: Number(
        row.querySelector('[data-testid="index-source-messages"]')?.textContent,
      ),
      complete:
        row
          .querySelector('[data-testid="index-source-state"]')
          ?.textContent?.trim() === 'complete',
    })),
  );
}

async function readProblems(page: Page): Promise<Record<string, number>> {
  const problems = await page
    .getByTestId('index-problem')
    .evaluateAll((items) =>
      items.map((item) => ({
        kind: (item as HTMLElement).dataset.kind ?? '',
        text: item.textContent ?? '',
      })),
    );
  return Object.fromEntries(
    problems.map(({ kind, text }) => [kind, digits(text)]),
  );
}

interface Comparison {
  locations: AcceptanceResult['locations'];
  mismatches: { path: string; app: number | null; oracle: number | null }[];
}

function compareWithOracle(
  sources: SourceRow[],
  oracle: OracleMailbox[],
): Comparison {
  const nfc = (path: string) => path.normalize('NFC');
  const app = new Map(sources.map((s) => [nfc(s.path), s.messages]));
  const expected = new Map(oracle.map((m) => [nfc(m.path), m.messages]));
  const mismatches: Comparison['mismatches'] = [];
  let compared = 0;
  for (const [path, messages] of expected) {
    if (messages === null) continue;
    compared++;
    if (app.get(path) !== messages) {
      mismatches.push({ path, app: app.get(path) ?? null, oracle: messages });
    }
  }
  for (const [path, messages] of app) {
    if (!expected.has(path))
      mismatches.push({ path, app: messages, oracle: null });
  }
  const sum = (counts: Iterable<number | null>) =>
    [...counts].reduce<number>((total, n) => total + (n ?? 0), 0);
  return {
    locations: {
      app: sum(app.values()),
      oracle: sum(expected.values()),
      compared,
      mismatched: mismatches.length,
      withoutOracle: [...expected.values()].filter((n) => n === null).length,
    },
    mismatches,
  };
}

interface Settled {
  text: string;
  /** Time from the action to the list's answer. */
  answeredAfterMs: number;
}

interface ListAnswers {
  /** Every busy to idle change of the list. */
  any: number;
  /** Only those that ended a change of filter, not a refresh of the same one. */
  filterChange: number;
}

declare global {
  interface Window {
    listAnswers: ListAnswers;
    listIdleSince: (since: ListAnswers, filterChange: boolean) => boolean;
  }
}

// The list is busy from the start of a query until its pages are shown. A refresh of the same filter, such as the throttled one after indexing, runs the same busy cycle, so an action that changes the filter waits for the cycle that ended its own change.
const installListAnswers = () => {
  window.listAnswers = { any: 0, filterChange: 0 };
  const pane = () => document.querySelector('[data-testid="message-pane"]');
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.attributeName === 'aria-busy' && record.oldValue === 'true') {
        window.listAnswers.any++;
      }
      if (
        record.attributeName === 'data-searching' &&
        record.oldValue === 'true'
      ) {
        window.listAnswers.filterChange++;
      }
    }
  }).observe(document, {
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-busy', 'data-searching'],
    attributeOldValue: true,
  });
  window.listIdleSince = (since, filterChange) =>
    (filterChange
      ? window.listAnswers.filterChange > since.filterChange
      : window.listAnswers.any > since.any) &&
    pane()?.getAttribute('aria-busy') === 'false';
};

async function waitUntilIdle(page: Page): Promise<ListAnswers> {
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="message-pane"]')
        ?.getAttribute('aria-busy') === 'false',
    undefined,
    { timeout: OUTCOME_TIMEOUT_MS },
  );
  return page.evaluate(() => ({ ...window.listAnswers }));
}

const messageCountText = async (page: Page) =>
  (await page.getByTestId('message-count').textContent())?.trim() ?? '';

// A list that never answers fails the run: waitForFunction times out. `filterChange` is false for an action that may leave the filter as it is.
async function settleAfter(
  page: Page,
  action: () => Promise<unknown>,
  filterChange = true,
): Promise<Settled> {
  const answers = await waitUntilIdle(page);
  const started = Date.now();
  await action();
  await page.waitForFunction(
    ({ since, change }) => window.listIdleSince(since, change),
    { since: answers, change: filterChange },
    { timeout: OUTCOME_TIMEOUT_MS },
  );
  return {
    text: await messageCountText(page),
    answeredAfterMs: Date.now() - started,
  };
}

// The click and the clock run in the page, so the timing holds no test round trips.
async function openFolder(page: Page, folderIndex: number): Promise<Settled> {
  const answers = await waitUntilIdle(page);
  const answeredAfterMs = await page.evaluate(
    async ({ index, since, timeoutMs }) => {
      const started = performance.now();
      const folders = document.querySelectorAll(
        '[data-testid="folder-select"]',
      );
      (folders.item(index) as HTMLElement).click();
      while (!window.listIdleSince(since, true)) {
        if (performance.now() - started > timeoutMs) {
          throw new Error('The list did not answer the folder click.');
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return performance.now() - started;
    },
    { index: folderIndex, since: answers, timeoutMs: OUTCOME_TIMEOUT_MS },
  );
  return { text: await messageCountText(page), answeredAfterMs };
}

const countOf = (text: string) => (text === 'No messages' ? 0 : digits(text));

const listOf = (page: Page) => page.getByTestId('message-list');

const rowAt = (page: Page, index: number) =>
  page.locator(`[data-testid="message-row"][data-index="${index}"]`);

type ReaderOutcome =
  | 'ok'
  | 'read'
  | 'parse'
  | 'not-found'
  | 'stale'
  | 'files-unavailable'
  | 'source-timeout'
  | 'missing-message-id';

// Every outcome element carries the id of the message it belongs to, so the previous message's state never counts.
async function readerOutcome(
  page: Page,
  messageId: string,
): Promise<ReaderOutcome> {
  await page
    .waitForFunction(
      (id) =>
        document.querySelector(
          `:is([data-testid="message-headers"], [data-testid="reader-error"], [data-testid="reader-needs-folder"])[data-message-id="${id}"]`,
        ),
      messageId,
      { timeout: OUTCOME_TIMEOUT_MS },
    )
    .then((handle) => handle.dispose());
  return classifyReader(page);
}

async function classifyReader(page: Page): Promise<ReaderOutcome> {
  if (await page.getByTestId('reader-needs-folder').count()) {
    return 'files-unavailable';
  }
  const errorBox = page.getByTestId('reader-error');
  if ((await errorBox.count()) === 0) return 'ok';
  const error = (await errorBox.textContent()) ?? '';
  if (error.includes('could not read this message')) return 'read';
  if (error.includes('could not parse this message')) return 'parse';
  if (error.includes('no longer in the index')) return 'not-found';
  return 'stale';
}

async function scrollToRow(
  page: Page,
  index: number,
  total: number,
): Promise<number> {
  const list = listOf(page);
  const { scrollTop, clientHeight } = await list.evaluate((el) => ({
    scrollTop: el.scrollTop,
    clientHeight: el.clientHeight,
  }));
  const target = scrollTopForRow(
    index,
    { scrollTop, height: clientHeight },
    scrollGeometry(total, clientHeight),
  );
  const started = Date.now();
  await list.evaluate((el, top) => {
    el.scrollTop = top;
  }, target);
  await rowAt(page, index).waitFor({ timeout: OUTCOME_TIMEOUT_MS });
  return Date.now() - started;
}

interface Sampling {
  opened: number;
  sourceViews: number;
  errors: Record<string, number>;
  openMs: number[];
  folderOpenMs: number[];
  rowScrollMs: number[];
  foldersSampled: number;
  /** Errors on a folder's first row, and in its Source view. */
  firstRowErrors: number;
  sourceViewErrors: number;
  dedup: AcceptanceResult['dedup'];
}

async function sampleFolders(page: Page): Promise<Sampling> {
  const sampling: Sampling = {
    opened: 0,
    sourceViews: 0,
    errors: {},
    openMs: [],
    folderOpenMs: [],
    rowScrollMs: [],
    foldersSampled: 0,
    firstRowErrors: 0,
    sourceViewErrors: 0,
    dedup: { checked: 0, mismatched: 0 },
  };
  const noteError = (outcome: ReaderOutcome) => {
    if (outcome !== 'ok') {
      sampling.errors[outcome] = (sampling.errors[outcome] ?? 0) + 1;
    }
  };
  // Row 0 is the root, which is already selected. The tree counts reload on their own after Show deleted, so every other row is opened and the list decides which are empty.
  const rows = await page.getByTestId('folder-select').count();
  for (let folder = 1; folder < rows; folder++) {
    const { text, answeredAfterMs } = await openFolder(page, folder);
    const total = countOf(text);
    if (total === 0) continue;
    sampling.folderOpenMs.push(answeredAfterMs);
    sampling.foldersSampled++;
    const indices = new Set([0, Math.floor(total / 2), total - 1]);
    for (const index of indices) {
      sampling.rowScrollMs.push(await scrollToRow(page, index, total));
      const messageId = await rowAt(page, index).getAttribute(
        'data-message-id',
      );
      const started = Date.now();
      await rowAt(page, index).click();
      const outcome: ReaderOutcome = messageId
        ? await readerOutcome(page, messageId)
        : 'missing-message-id';
      sampling.openMs.push(Date.now() - started);
      sampling.opened++;
      noteError(outcome);
      if (outcome === 'ok') await checkCopies(page, index, sampling.dedup);
      if (index === 0 && outcome !== 'ok') sampling.firstRowErrors++;
      if (index === 0 && outcome === 'ok') {
        await viewSource(page, sampling, noteError);
      }
    }
  }
  return sampling;
}

// The reader's locations come with the message, so they belong to the row that was just opened.
async function checkCopies(
  page: Page,
  index: number,
  dedup: AcceptanceResult['dedup'],
): Promise<void> {
  const marker = rowAt(page, index).getByTestId('row-locations');
  if ((await marker.count()) === 0) return;
  dedup.checked++;
  const buttons = await page.getByTestId('message-location').allTextContents();
  const heading = page.getByTestId('message-locations').locator('h3');
  const agree =
    (await heading.count()) === 1 &&
    copiesAgree(
      ((await marker.textContent()) ?? '').trim(),
      ((await heading.textContent()) ?? '').trim(),
      buttons.map((text) => text.trim()),
    );
  if (!agree) dedup.mismatched++;
}

async function viewSource(
  page: Page,
  sampling: Sampling,
  noteError: (outcome: ReaderOutcome) => void,
): Promise<void> {
  const toggle = page.getByTestId('toggle-source');
  await toggle.click();
  const pressed = await expect(toggle)
    .toHaveAttribute('aria-pressed', 'true', { timeout: BOUNDED_MS })
    .then(() => true)
    .catch(() => false);
  const shown =
    pressed &&
    (await page
      .waitForFunction(
        () =>
          !document.querySelector('[data-testid="reader-loading"]') &&
          document.querySelector(
            '[data-testid="message-source"], [data-testid="reader-error"], [data-testid="reader-needs-folder"]',
          ),
        undefined,
        { timeout: OUTCOME_TIMEOUT_MS },
      )
      .then((handle) => handle.dispose())
      .then(() => true)
      .catch(() => false));
  const outcome = shown ? await classifyReader(page) : 'source-timeout';
  if (outcome === 'ok') {
    sampling.sourceViews++;
  } else {
    sampling.sourceViewErrors++;
    noteError(outcome);
  }
  // A Source view that never came up must not be toggled on by the reset click.
  if ((await toggle.getAttribute('aria-pressed')) === 'true') {
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  }
}

interface Box {
  top: number;
  bottom: number;
}

// Locator.boundingBox has no timeout of its own.
const boxOf = (locator: Locator): Promise<Box | null> =>
  locator
    .evaluate(
      (el) => {
        const { top, bottom } = el.getBoundingClientRect();
        return { top, bottom };
      },
      undefined,
      { timeout: BOUNDED_MS },
    )
    .catch(() => null);

const selectedRow = (page: Page): Locator =>
  page.locator('[data-testid="message-row"][aria-selected="true"]');

async function selectedIndex(page: Page): Promise<number | null> {
  const index = await selectedRow(page)
    .first()
    .getAttribute('data-index', {
      timeout: 1000,
    })
    .catch(() => null);
  return index === null ? null : Number(index);
}

async function checkSortedByDate(
  page: Page,
  rows: number,
  total: number,
): Promise<boolean> {
  const expectedRows = Math.min(rows, total);
  const dates = await page.locator('[data-testid="message-row"]').evaluateAll(
    (elements, limit) =>
      elements
        .map((el) => ({
          index: Number((el as HTMLElement).dataset.index),
          date:
            el
              .querySelector('[data-testid="row-date"] time')
              ?.getAttribute('datetime') ?? '',
        }))
        .filter(({ index }) => index < limit)
        .sort((a, b) => a.index - b.index)
        .map(({ date }) => date),
    rows,
  );
  return isOldestFirst(dates, expectedRows);
}

async function clickSortUntil(page: Page, direction: string): Promise<void> {
  const byDate = page.getByTestId('sort-date');
  for (let click = 0; click < 3; click++) {
    if ((await byDate.getAttribute('data-direction')) === direction) break;
    await settleAfter(page, () => byDate.click());
  }
  await expect(byDate).toHaveAttribute('data-direction', direction);
}

interface UxOutcome {
  ux: AcceptanceResult['ux'];
  total: number;
  /** Queries that showed an error or a warning. */
  flawedQueries: string[];
}

const searchInput = (page: Page) => page.getByTestId('search-input');

// Typing the text the box already holds changes no filter.
async function fillSearch(page: Page, text: string): Promise<Settled> {
  const changes = (await searchInput(page).inputValue()) !== text;
  return settleAfter(page, () => searchInput(page).fill(text), changes);
}

async function runUxChecks(page: Page): Promise<UxOutcome> {
  const showDeleted = page.getByTestId('show-deleted');
  await settleAfter(
    page,
    () => showDeleted.uncheck(),
    await showDeleted.isChecked(),
  );
  const rootSelected =
    (await page.getByTestId('folder').first().getAttribute('aria-selected')) ===
    'true';
  const total = countOf(
    (
      await settleAfter(
        page,
        () => page.getByTestId('folder-select').first().click(),
        !rootSelected,
      )
    ).text,
  );

  const queries: Record<string, number> = {};
  const flawedQueries: string[] = [];
  for (const query of UX_QUERIES) {
    queries[query] = countOf((await fillSearch(page, query)).text);
    const flaws =
      (await page.getByTestId('list-error').count()) +
      (await page.getByTestId('search-warning').count());
    if (flaws > 0) flawedQueries.push(query);
  }

  await fillSearch(page, '');
  await page.getByTestId('advanced-search-toggle').click();
  await expect(page.getByTestId('advanced-search')).toBeVisible();
  const roundTripCount = countOf(
    (await settleAfter(page, () => page.getByTestId('adv-attachment').check()))
      .text,
  );
  const advancedRoundTrip =
    (await page.getByTestId('search-input').inputValue()) ===
      'has:attachment' && roundTripCount === queries['has:attachment'];
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('advanced-search')).toBeHidden();

  await fillSearch(page, '');
  await clickSortUntil(page, 'oldest');
  const dateSortOrdered = await checkSortedByDate(page, DATE_ROWS, total);
  await clickSortUntil(page, 'newest');

  let keyboardSteps = 0;
  let lastRowReached = total === 0;
  if (total > 0) {
    const wanted = Math.min(KEY_STEPS, total - 1);
    await rowAt(page, 0).click();
    for (let step = 1; step <= wanted; step++) {
      await page.keyboard.press('j');
      await expect
        .poll(() => selectedIndex(page), { timeout: 30_000 })
        .toBe(step)
        .catch(() => undefined);
    }
    keyboardSteps = (await selectedIndex(page)) ?? 0;

    await page.keyboard.press('End');
    await expect
      .poll(
        async () => selectedRow(page).first().getAttribute('aria-posinset'),
        {
          timeout: 60_000,
        },
      )
      .toBe(String(total))
      .catch(() => undefined);
    const selected = selectedRow(page).first();
    const position = await selected
      .getAttribute('aria-posinset', { timeout: BOUNDED_MS })
      .catch(() => null);
    const rowBox = await boxOf(selected);
    const listBox = await boxOf(listOf(page));
    lastRowReached =
      position === String(total) &&
      rowBox !== null &&
      listBox !== null &&
      rowBox.top >= listBox.top &&
      rowBox.bottom <= listBox.bottom;
  }

  const axe = await new AxeBuilder({ page })
    .exclude('[data-testid="message-body"]')
    .analyze();

  return {
    ux: {
      queries,
      advancedRoundTrip,
      dateSortOrdered,
      keyboardSteps,
      lastRowReached,
      axeViolations: axe.violations.length,
    },
    total,
    flawedQueries,
  };
}

const archiveParam = (page: Page) =>
  new URL(page.url()).searchParams.get('archive');

declare global {
  interface Window {
    progressTexts: string[];
    statusTexts: string[];
  }
}

// An unchanged archive must not show a mailbox to read, however briefly. The status texts prove the observer was alive.
const recordIndexProgress = () => {
  window.progressTexts = [];
  window.statusTexts = [];
  const record = (testId: string, into: string[]) => {
    const text = document.querySelector(
      `[data-testid="${testId}"]`,
    )?.textContent;
    if (text && into.at(-1) !== text) into.push(text);
  };
  new MutationObserver(() => {
    record('index-progress', window.progressTexts);
    record('index-status', window.statusTexts);
  }).observe(document, {
    subtree: true,
    childList: true,
    characterData: true,
  });
};

interface Reopened {
  reopen: AcceptanceResult['reopen'];
  sameArchive: boolean;
  observedCompletion: boolean;
}

// Reports what it saw and leaves the assertions to the caller, which writes the results first.
async function reopenArchive(page: Page, archive: string): Promise<Reopened> {
  const firstId = archiveParam(page);
  await page.getByTestId('close-archive').click();
  await page.getByTestId('folder-input').waitFor({ state: 'attached' });
  await page.evaluate(recordIndexProgress);

  const started = Date.now();
  await page.getByTestId('folder-input').setInputFiles(archive);
  await expect(page.getByTestId('index-status')).toHaveText('Index complete.', {
    timeout: 0,
  });
  const indexSeconds = seconds(Date.now() - started);

  const sameArchive = firstId !== null && archiveParam(page) === firstId;
  const { texts, statuses } = await page.evaluate(() => ({
    texts: window.progressTexts,
    statuses: window.statusTexts,
  }));
  const mailboxesRead = Math.max(
    0,
    ...texts.map((text) =>
      digits(/ of ([\d.,]+) mailbox/.exec(text)?.[1] ?? '0'),
    ),
  );
  return {
    reopen: { indexSeconds, mailboxesRead },
    sameArchive,
    observedCompletion: statuses.includes('Index complete.'),
  };
}

// The index of a real archive is large: leave nothing in the profile's pool.
async function removeArchive(page: Page): Promise<void> {
  await page.getByTestId('close-archive').click();
  await page.getByTestId('remove-archive').click();
  await page.getByTestId('remove-archive-confirm').click();
  await expect(page.getByTestId('remembered-archive')).toHaveCount(0);
  // Not matched against the full text, which holds the folder name.
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="start-notice"]')
        ?.textContent?.startsWith('Removed ') === true,
    undefined,
    { timeout: OUTCOME_TIMEOUT_MS },
  );
}

test('opens, indexes, samples and searches a real archive', async ({
  page,
  baseURL,
}) => {
  const { archive, label } = readEnv();
  const oracle = await countArchive(archive);

  let pageErrors = 0;
  let consoleErrors = 0;
  page.on('pageerror', () => pageErrors++);
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors++;
  });
  const cspViolations = await collectCspViolations(page);

  await page.goto(`${baseURL}/`);
  const scanStarted = Date.now();
  await page.getByTestId('folder-input').setInputFiles(archive);
  await page.getByTestId('archive-name').waitFor({ timeout: 0 });
  const scanSeconds = seconds(Date.now() - scanStarted);

  const indexStarted = Date.now();
  const progress = setInterval(() => {
    void page
      .getByTestId('index-progress')
      .textContent({ timeout: 1000 })
      .then((text) => {
        if (text) console.log(text);
      })
      .catch(() => undefined);
  }, PROGRESS_INTERVAL_MS);
  try {
    await expect(page.getByTestId('index-status')).toHaveText(
      'Index complete.',
      { timeout: 0 },
    );
  } finally {
    clearInterval(progress);
  }
  const indexSeconds = seconds(Date.now() - indexStarted);

  const details = await openIndexDetails(page);
  const sources = await readSources(page);
  const problems = await readProblems(page);
  await details.getByRole('button', { name: 'Close' }).click();
  await expect(details).toHaveJSProperty('open', false);
  const { locations, mismatches } = compareWithOracle(sources, oracle);

  const distinctMessages = countOf(
    (await settleAfter(page, () => page.getByTestId('show-deleted').check()))
      .text,
  );

  const sampling = await sampleFolders(page);
  const { ux, total, flawedQueries } = await runUxChecks(page);

  const { reopen, sameArchive, observedCompletion } = await reopenArchive(
    page,
    archive,
  );

  const userAgent = await page.evaluate(() => navigator.userAgent);
  const result: AcceptanceResult = {
    label,
    ranAt: new Date().toISOString(),
    browser: `chromium ${/Chrome\/([\d.]+)/.exec(userAgent)?.[1] ?? 'unknown'}`,
    mailboxes: { app: sources.length, oracle: oracle.length },
    folders: sampling.foldersSampled,
    locations,
    distinctMessages,
    problems,
    reopen,
    dedup: sampling.dedup,
    sample: {
      opened: sampling.opened,
      sourceViews: sampling.sourceViews,
      errors: sampling.errors,
    },
    cspViolations: (await cspViolations()).length,
    pageErrors,
    consoleErrors,
    timings: {
      scanSeconds,
      indexSeconds,
      openP50Ms: percentiles(sampling.openMs, 50),
      openP95Ms: percentiles(sampling.openMs, 95),
      folderOpenP50Ms: percentiles(sampling.folderOpenMs, 50),
      folderOpenP95Ms: percentiles(sampling.folderOpenMs, 95),
      rowScrollP50Ms: percentiles(sampling.rowScrollMs, 50),
      rowScrollP95Ms: percentiles(sampling.rowScrollMs, 95),
    },
    ux,
  };

  mkdirSync(RESULTS_DIR, { recursive: true });
  writeFileSync(
    join(RESULTS_DIR, `${label}.json`),
    `${JSON.stringify(result, null, 2)}\n`,
  );
  // Paths name real folders: for local debugging only, never committed, reported or printed.
  const incompleteSources = sources
    .filter((source) => !source.complete)
    .map((source) => source.path);
  writeFileSync(
    join(RESULTS_DIR, `${label}.mismatches.json`),
    `${JSON.stringify({ mismatches, incompleteSources }, null, 2)}\n`,
  );

  await removeArchive(page);

  expect(result.mailboxes.app).toBe(result.mailboxes.oracle);
  expect(result.locations.mismatched).toBe(0);
  expect(result.sample.errors).toEqual({});
  expect(result.pageErrors).toBe(0);
  expect(result.cspViolations).toBe(0);
  expect(sameArchive, 'reopened the same archive').toBe(true);
  expect(observedCompletion, 'the reopen observer saw the status').toBe(true);
  expect(result.reopen.mailboxesRead, 'mailboxes read on reopen').toBe(0);
  expect(result.dedup.mismatched, 'copy counts that disagree').toBe(0);
  if (locations.app > distinctMessages) {
    expect(
      result.dedup.checked,
      'copies checked where the archive holds duplicates',
    ).toBeGreaterThan(0);
  }
  expect(incompleteSources.length, 'incomplete sources').toBe(0);
  expect(
    sampling.sourceViews + sampling.firstRowErrors + sampling.sourceViewErrors,
    'folders with a source view or a classified error',
  ).toBe(sampling.foldersSampled);
  expect(flawedQueries).toEqual([]);
  expect(result.ux.advancedRoundTrip).toBe(true);
  expect(result.ux.dateSortOrdered).toBe(true);
  expect(result.ux.lastRowReached).toBe(true);
  expect(result.ux.keyboardSteps).toBe(
    Math.max(0, Math.min(KEY_STEPS, total - 1)),
  );
  expect(result.ux.axeViolations).toBe(0);
});
