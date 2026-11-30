import type { CheckId, CheckResult } from './report';

export function describeError(error: unknown): string {
  return error instanceof Error
    ? `${error.name}: ${error.message}`
    : String(error);
}

export async function runCheck(
  id: CheckId,
  check: () => Promise<boolean | string>,
  timeoutMs = 5000,
): Promise<CheckResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<CheckResult>((resolve) => {
    timer = setTimeout(
      () =>
        resolve({
          id,
          status: 'error',
          detail: `timeout after ${timeoutMs} ms`,
        }),
      timeoutMs,
    );
  });
  const outcome = (async (): Promise<CheckResult> => {
    try {
      const value = await check();
      return typeof value === 'string'
        ? { id, status: 'supported', detail: value }
        : { id, status: value ? 'supported' : 'unsupported', detail: '' };
    } catch (error) {
      return { id, status: 'error', detail: describeError(error) };
    }
  })();
  try {
    return await Promise.race([outcome, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
