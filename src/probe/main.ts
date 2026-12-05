import * as Comlink from 'comlink';
import { createProbeWorker } from '#create-probe-worker';
import type { BuildFlavor } from '../buildFlavor';
import { describeErrorForLog } from '../core/errors';
import { runMainThreadChecks } from './mainThreadChecks';
import type { ProbeWorkerApi, ProbeWorkerResult } from './probeWorker';
import { WORKER_CHECK_IDS, type CheckResult, type ProbeReport } from './report';

const WORKER_TIMEOUT_MS = 60000;

declare global {
  interface Window {
    __probe?: ProbeReport;
  }
}

function buildFlavor(): BuildFlavor {
  return import.meta.env.MODE === 'single' ? 'single' : 'hosted';
}

function phaseFromUrl(): 1 | 2 {
  return new URLSearchParams(location.search).get('phase') === '2' ? 2 : 1;
}

function failedWorkerChecks(reason: string): ProbeWorkerResult {
  return {
    checks: WORKER_CHECK_IDS.map((id) => ({
      id,
      status: 'error' as const,
      detail: reason,
    })),
    sqliteVersion: null,
  };
}

// A worker that never starts leaves the Comlink call pending, so the start error and a deadline end it.
async function runProbeWorker(phase: 1 | 2): Promise<ProbeWorkerResult> {
  let worker: Worker | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const probeWorker = createProbeWorker();
    worker = probeWorker;
    const failed = new Promise<ProbeWorkerResult>((resolve) => {
      probeWorker.addEventListener('error', (event) =>
        resolve(
          failedWorkerChecks(
            `probe worker failed: ${event.message || 'worker failed to start'}`,
          ),
        ),
      );
      timer = setTimeout(
        () =>
          resolve(
            failedWorkerChecks(
              `probe worker timeout after ${WORKER_TIMEOUT_MS} ms`,
            ),
          ),
        WORKER_TIMEOUT_MS,
      );
    });
    const api = Comlink.wrap<ProbeWorkerApi>(probeWorker);
    return await Promise.race([api.runWorkerChecks(phase), failed]);
  } catch (error) {
    return failedWorkerChecks(
      `probe worker failed: ${describeErrorForLog(error)}`,
    );
  } finally {
    clearTimeout(timer);
    worker?.terminate();
  }
}

function renderReport(report: ProbeReport): void {
  const table = document.createElement('table');
  table.dataset.testid = 'probe-table';
  const head = table.createTHead().insertRow();
  for (const title of ['Check', 'Status', 'Detail']) {
    head.appendChild(document.createElement('th')).textContent = title;
  }
  const body = table.createTBody();
  for (const check of report.checks) {
    const row = body.insertRow();
    row.dataset.check = check.id;
    row.insertCell().textContent = check.id;
    row.insertCell().textContent = check.status;
    row.insertCell().textContent = check.detail;
  }
  const json = document.createElement('pre');
  json.dataset.testid = 'probe-json';
  json.textContent = JSON.stringify(report, null, 2);
  const container = document.getElementById('probe');
  if (!container) throw new Error('The probe page has no #probe element.');
  container.replaceChildren(table, json);
}

async function main(): Promise<void> {
  const cspViolations: string[] = [];
  document.addEventListener('securitypolicyviolation', (event) => {
    cspViolations.push(`${event.violatedDirective}: ${event.blockedURI}`);
  });

  const mainChecks: CheckResult[] = await runMainThreadChecks();
  const worker = await runProbeWorker(phaseFromUrl());

  const report: ProbeReport = {
    build: buildFlavor(),
    origin: location.origin,
    userAgent: navigator.userAgent,
    sqliteVersion: worker.sqliteVersion,
    checks: [...mainChecks, ...worker.checks],
    cspViolations,
  };
  window.__probe = report;
  renderReport(report);
}

void main();
