import { describeErrorForLog } from '../core/errors';
import type { CheckId, CheckResult } from './report';

// Thrown by a check when the API it needs is absent, as opposed to present and failing.
export class UnsupportedError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'UnsupportedError';
  }
}

export async function runCheck(
  id: CheckId,
  check: (signal: AbortSignal) => Promise<boolean | string>,
  timeoutMs = 5000,
): Promise<CheckResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();
  const timeout = new Promise<CheckResult>((resolve) => {
    timer = setTimeout(() => {
      controller.abort(new Error(`timeout after ${timeoutMs} ms`));
      resolve({
        id,
        status: 'error',
        detail: `timeout after ${timeoutMs} ms`,
      });
    }, timeoutMs);
  });
  const outcome = (async (): Promise<CheckResult> => {
    try {
      const value = await check(controller.signal);
      return typeof value === 'string'
        ? { id, status: 'supported', detail: value }
        : { id, status: value ? 'supported' : 'unsupported', detail: '' };
    } catch (error) {
      if (error instanceof UnsupportedError) {
        return { id, status: 'unsupported', detail: error.message };
      }
      return { id, status: 'error', detail: describeErrorForLog(error) };
    }
  })();
  try {
    return await Promise.race([outcome, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
