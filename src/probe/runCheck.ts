import type { CheckId, CheckResult } from './report';

export function describeError(error: unknown): string {
  return error instanceof Error
    ? `${error.name}: ${error.message}`
    : String(error);
}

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
      return { id, status: 'error', detail: describeError(error) };
    }
  })();
  try {
    return await Promise.race([outcome, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
