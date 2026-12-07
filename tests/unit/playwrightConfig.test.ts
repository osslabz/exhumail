import { afterEach, describe, expect, it, vi } from 'vitest';

async function configWith(env: Record<string, string>) {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  vi.resetModules();
  const { default: config } = await import('../../playwright.config.ts');
  return config;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('playwright config', () => {
  it('keeps an HTML report of e2e runs in CI', async () => {
    const config = await configWith({ CI: '1', EXHUMAIL_ARCHIVE: '' });
    expect(config.reporter).toEqual([['list'], ['html', { open: 'never' }]]);
  });

  it('writes no HTML report while a real archive is set, also in CI', async () => {
    const config = await configWith({ CI: '1', EXHUMAIL_ARCHIVE: '/archive' });
    expect(config.reporter).toBe('list');
    expect(config.projects?.map(({ name }) => name)).toContain('acceptance');
  });
});
