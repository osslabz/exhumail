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
import { openIndexDetails } from '../e2e/helpers/archiveFixtures';
import { control, CONTROLS } from '../e2e/helpers/controls';
import { collectCspViolations } from '../e2e/helpers/cspViolations';
import { rowAt, searchInput } from '../e2e/helpers/messageList';
import { archiveParam } from '../e2e/helpers/rememberedRecords';
import {
  INDEX_OUTCOMES,
  indexFailure,
  OPEN_OUTCOMES,
  openFailure,
  oracleFailure,
  uploadFailure,
} from './appOutcome';
import { copiesAgree } from './copies';
import { isOldestFirst } from './dateOrder';
import {
  countFolders,
  countMessages,
  readArchive,
  type OracleFolder,
} from './oracle';
import { progressCounts } from './progressCounts';

const RESULTS_DIR = 'acceptance-results';
const PROGRESS_INTERVAL_MS = 30_000;
const KEY_STEPS = 5;
const DATE_ROWS = 10;
const BOUNDED_MS = 5000;
const POLL_MS = 100;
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

interface FolderRow {
  folderPath: string;
  /** `null` until the folder counts load. */
  messages: number | null;
  complete: boolean;
}

async function readFolderRows(page: Page): Promise<FolderRow[]> {
  return page.getByTestId('index-folder').evaluateAll((rows) =>
    rows.map((row) => {
      const messages =
        row
          .querySelector('[data-testid="index-folder-messages"]')
          ?.textContent?.trim() ?? '';
      return {
        folderPath: (row as HTMLElement).dataset.folderPath ?? '',
        messages: messages === '' ? null : Number(messages),
        complete:
          row
            .querySelector('[data-testid="index-folder-state"]')
            ?.textContent?.trim() === 'complete',
      };
    }),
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

type DeletedMessages = 'hidden' | 'shown';

interface FolderMismatch {
  folderPath: string;
  deleted: DeletedMessages;
  app: number | null;
  oracle: number | null;
}

interface FolderReading {
  deleted: DeletedMessages;
  rows: FolderRow[];
  oracle: OracleFolder[];
}

// A folder on one side only is a mismatch; one the oracle has no count for is not compared.
function folderMismatches({
  deleted,
  rows,
  oracle,
}: FolderReading): FolderMismatch[] {
  const nfc = (path: string) => path.normalize('NFC');
  const app = new Map(rows.map((r) => [nfc(r.folderPath), r.messages]));
  const expected = new Map(oracle.map((f) => [nfc(f.folderPath), f.messages]));
  const mismatches: FolderMismatch[] = [];
  for (const [folderPath, messages] of expected) {
    if (messages === null) continue;
    const listed = app.get(folderPath) ?? null;
    if (listed !== messages) {
      mismatches.push({ folderPath, deleted, app: listed, oracle: messages });
    }
  }
  for (const [folderPath, messages] of app) {
    if (!expected.has(folderPath)) {
      mismatches.push({ folderPath, deleted, app: messages, oracle: null });
    }
  }
  return mismatches;
}

interface Comparison {
  folderCounts: AcceptanceResult['folderCounts'];
  mismatches: FolderMismatch[];
}

function compareWithOracle(
  hidden: FolderReading,
  shown: FolderReading,
): Comparison {
  const readings = [hidden, shown];
  const mismatches = readings.flatMap(folderMismatches);
  const oracleCounts = readings.flatMap(({ oracle }) =>
    oracle.map(({ messages }) => messages),
  );
  return {
    folderCounts: {
      app: hidden.rows.length,
      oracle: hidden.oracle.length,
      compared: oracleCounts.filter((n) => n !== null).length,
      mismatched: mismatches.length,
      withoutOracle: oracleCounts.filter((n) => n === null).length,
    },
    mismatches,
  };
}

// The mark says which counts the dialog holds; a mismatch must still last BOUNDED_MS to count.
async function readFolderCounts(
  page: Page,
  deleted: DeletedMessages,
  oracle: OracleFolder[],
): Promise<FolderReading> {
  await expect(
    page.getByTestId('index-details'),
    'the dialog holds the counts of this reading',
  ).toHaveAttribute('data-include-deleted', String(deleted === 'shown'), {
    timeout: OUTCOME_TIMEOUT_MS,
  });
  const settledBy = Date.now() + BOUNDED_MS;
  for (;;) {
    const reading = { deleted, rows: await readFolderRows(page), oracle };
    if (folderMismatches(reading).length === 0 || Date.now() > settledBy) {
      return reading;
    }
    await page.waitForTimeout(POLL_MS);
  }
}

// No timeout: scanning and indexing a real archive take as long as they take, but a refusal or an error ends the wait.
async function firstShown(
  page: Page,
  testIds: readonly string[],
): Promise<{ testId: string; text: string }> {
  const outcome = page
    .locator(testIds.map((id) => `[data-testid="${id}"]`).join(', '))
    .first();
  await outcome.waitFor({ timeout: 0 });
  return outcome.evaluate((element) => ({
    testId: (element as HTMLElement).dataset.testid ?? '',
    text: element.textContent?.trim() ?? '',
  }));
}

async function waitForArchive(page: Page): Promise<void> {
  const failure = openFailure((await firstShown(page, OPEN_OUTCOMES)).testId);
  if (failure !== undefined) throw new Error(failure);
}

async function waitForIndex(page: Page): Promise<void> {
  const { testId, text } = await firstShown(page, INDEX_OUTCOMES);
  const failure = indexFailure(testId, text);
  if (failure !== undefined) throw new Error(failure);
}

async function closeIndexDetails(details: Locator): Promise<void> {
  await details.getByRole('button', { name: 'Close' }).click();
  await expect(details).toHaveJSProperty('open', false);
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

// A same-filter refresh, like the one after indexing, is busy too, so a filter change waits for its own search cycle.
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

// A list that never answers times out waitForFunction; `filterChange` is false where the filter may stay as it is.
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
  // Row 0, the root, is selected; tree counts reload alone after Show deleted, so the list decides which are empty.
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
  const toggle = control(page, 'toggleSource');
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
  // The name says what the next click does, so it changes with every click.
  const byDate = page.getByRole('button', {
    name: new RegExp(
      `^(${CONTROLS.sortDateOldestFirst.name}|${CONTROLS.sortDateNewestFirst.name})$`,
    ),
  });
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

// Typing the text the box already holds changes no filter.
async function fillSearch(page: Page, text: string): Promise<Settled> {
  const changes = (await searchInput(page).inputValue()) !== text;
  return settleAfter(page, () => searchInput(page).fill(text), changes);
}

async function runUxChecks(page: Page): Promise<UxOutcome> {
  const showDeleted = control(page, 'showDeleted');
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
  await control(page, 'advancedSearchToggle').click();
  await expect(page.getByTestId('advanced-search')).toBeVisible();
  const roundTripCount = countOf(
    (await settleAfter(page, () => control(page, 'advAttachment').check()))
      .text,
  );
  const advancedRoundTrip =
    (await searchInput(page).inputValue()) === 'has:attachment' &&
    roundTripCount === queries['has:attachment'];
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

declare global {
  interface Window {
    progressTexts: string[];
    statusTexts: string[];
  }
}

// Every progress report names a mailbox the run reads. The status texts prove the observer was alive.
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

// A file that vanished since the oracle read it fails the upload with its path in the message.
async function uploadArchive(page: Page, archive: string): Promise<void> {
  await page
    .getByTestId('folder-input')
    .setInputFiles(archive)
    .catch((error: unknown) => {
      throw new Error(uploadFailure(error));
    });
}

// Reports what it saw and leaves the assertions to the caller, which writes the results first.
async function reopenArchive(page: Page, archive: string): Promise<Reopened> {
  const firstId = archiveParam(page);
  await control(page, 'closeArchive').click();
  await page.getByTestId('folder-input').waitFor({ state: 'attached' });
  await page.evaluate(recordIndexProgress);

  const started = Date.now();
  await uploadArchive(page, archive);
  await waitForArchive(page);
  await waitForIndex(page);
  const indexSeconds = seconds(Date.now() - started);

  const sameArchive = firstId !== null && archiveParam(page) === firstId;
  const { texts, statuses } = await page.evaluate(() => ({
    texts: window.progressTexts,
    statuses: window.statusTexts,
  }));
  // The run shows this until its first report.
  const progressTexts = texts.filter(
    (text) => text.trim() !== 'Indexing…',
  ).length;
  return {
    reopen: { indexSeconds, progressTexts },
    sameArchive,
    observedCompletion: statuses.includes('Index complete.'),
  };
}

// The index of a real archive is large: leave nothing in the profile's pool.
async function removeArchive(page: Page): Promise<void> {
  await control(page, 'closeArchive').click();
  await page.getByTestId('remove-archive').click();
  await control(page, 'removeArchiveConfirm').click();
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
  const oracle = await readArchive(archive).catch((error: unknown) => {
    throw new Error(oracleFailure(error));
  });

  let pageErrors = 0;
  let consoleErrors = 0;
  page.on('pageerror', () => pageErrors++);
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors++;
  });
  const cspViolations = await collectCspViolations(page);

  await page.goto(`${baseURL}/`);
  const scanStarted = Date.now();
  await uploadArchive(page, archive);
  await waitForArchive(page);
  const scanSeconds = seconds(Date.now() - scanStarted);

  const indexStarted = Date.now();
  const progress = setInterval(() => {
    void page
      .getByTestId('index-progress')
      .textContent({ timeout: 1000 })
      .then((text) => {
        const counts = text === null ? undefined : progressCounts(text);
        if (counts) console.log(counts);
      })
      .catch(() => undefined);
  }, PROGRESS_INTERVAL_MS);
  try {
    await waitForIndex(page);
  } finally {
    clearInterval(progress);
  }
  const indexSeconds = seconds(Date.now() - indexStarted);

  const mailboxesScanned = digits(
    /([\d.,]+) mailbox/.exec(
      (await page.getByTestId('scan-summary').textContent()) ?? '',
    )?.[1] ?? null,
  );

  let details = await openIndexDetails(page);
  const problems = await readProblems(page);
  const hidden = await readFolderCounts(
    page,
    'hidden',
    countFolders(oracle, { includeDeleted: false }),
  );
  await closeIndexDetails(details);

  const distinctMessages = countOf(
    (await settleAfter(page, () => control(page, 'showDeleted').check())).text,
  );

  details = await openIndexDetails(page);
  const shown = await readFolderCounts(
    page,
    'shown',
    countFolders(oracle, { includeDeleted: true }),
  );
  await closeIndexDetails(details);
  const { folderCounts, mismatches } = compareWithOracle(hidden, shown);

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
    mailboxes: { app: mailboxesScanned, oracle: oracle.length },
    folders: sampling.foldersSampled,
    folderCounts,
    messages: {
      app: { live: total, withDeleted: distinctMessages },
      oracle: countMessages(oracle),
    },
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
  const incompleteFolders = hidden.rows
    .filter((row) => !row.complete)
    .map((row) => row.folderPath);
  writeFileSync(
    join(RESULTS_DIR, `${label}.mismatches.json`),
    `${JSON.stringify({ mismatches, incompleteFolders }, null, 2)}\n`,
  );

  await removeArchive(page);

  expect.soft(result.mailboxes.app, 'mailboxes').toBe(result.mailboxes.oracle);
  if (result.messages.oracle) {
    expect
      .soft(result.messages.app, 'message totals')
      .toEqual(result.messages.oracle);
  }
  expect
    .soft(result.folderCounts.mismatched, 'folder counts that disagree')
    .toBe(0);
  expect.soft(result.sample.errors, 'sample errors').toEqual({});
  expect.soft(result.pageErrors, 'page errors').toBe(0);
  expect.soft(result.cspViolations, 'CSP violations').toBe(0);
  expect.soft(sameArchive, 'reopened the same archive').toBe(true);
  expect
    .soft(observedCompletion, 'the reopen observer saw the status')
    .toBe(true);
  expect.soft(result.reopen.progressTexts, 'progress texts on reopen').toBe(0);
  expect.soft(result.dedup.mismatched, 'copy counts that disagree').toBe(0);
  const copies = oracle.reduce(
    (sum, { messages }) => sum + (messages?.length ?? 0),
    0,
  );
  if (copies > distinctMessages) {
    expect
      .soft(
        result.dedup.checked,
        'copies checked where the archive holds duplicates',
      )
      .toBeGreaterThan(0);
  }
  expect.soft(incompleteFolders.length, 'incomplete folders').toBe(0);
  expect
    .soft(
      sampling.sourceViews +
        sampling.firstRowErrors +
        sampling.sourceViewErrors,
      'folders with a source view or a classified error',
    )
    .toBe(sampling.foldersSampled);
  expect.soft(flawedQueries, 'queries with an error or a warning').toEqual([]);
  expect
    .soft(result.ux.advancedRoundTrip, 'advanced search round trip')
    .toBe(true);
  expect.soft(result.ux.dateSortOrdered, 'date sort ordered').toBe(true);
  expect.soft(result.ux.lastRowReached, 'last row reached').toBe(true);
  expect
    .soft(result.ux.keyboardSteps, 'keyboard steps')
    .toBe(Math.max(0, Math.min(KEY_STEPS, total - 1)));
  expect.soft(result.ux.axeViolations, 'axe violations').toBe(0);
});
