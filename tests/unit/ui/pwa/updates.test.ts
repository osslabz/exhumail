import { describe, expect, it, vi } from 'vitest';
import { elementAt } from '../../../../src/core/indexedAccess.ts';
import {
  watchForUpdates,
  type PendingUpdate,
  type RegisterServiceWorker,
} from '../../../../src/ui/pwa/updates.ts';
import { defined } from '../../../shared/defined.ts';

type Options = Parameters<RegisterServiceWorker>[0];

function setup() {
  let options: Options | undefined;
  let finishReload: () => void = () => {};
  const applyUpdate = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finishReload = resolve;
      }),
  );
  const register = vi.fn<RegisterServiceWorker>((given) => {
    options = given;
    return applyUpdate;
  });
  const updates: PendingUpdate[] = [];
  const warn = vi.fn();
  const reloadPage = vi.fn();
  watchForUpdates(register, (update) => updates.push(update), warn, reloadPage);
  return {
    reloadPage,
    register,
    applyUpdate,
    updates,
    warn,
    finishReload: () => finishReload(),
    options: () => defined(options, 'the registration options'),
  };
}

describe('watchForUpdates', () => {
  it('registers once and shows nothing while no new version waits', () => {
    const { register, updates, warn, applyUpdate } = setup();
    expect(register).toHaveBeenCalledTimes(1);
    expect(updates).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
    expect(applyUpdate).not.toHaveBeenCalled();
  });

  it('hands out an update when a new version waits', () => {
    const { options, updates } = setup();
    options().onNeedRefresh();
    expect(updates).toHaveLength(1);
  });

  it('applies the update only on reload, and reload lasts until it is applied', async () => {
    const { options, updates, applyUpdate, finishReload } = setup();
    options().onNeedRefresh();
    expect(applyUpdate).not.toHaveBeenCalled();

    let settled = false;
    const reloading = elementAt(updates, 0)
      .reload()
      .then(() => (settled = true));
    expect(applyUpdate).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(settled).toBe(false);

    finishReload();
    await reloading;
    expect(settled).toBe(true);
  });

  it('reloads the page when the new version takes control after this tab asked for it', () => {
    const { options, updates, reloadPage } = setup();
    options().onNeedRefresh();
    void elementAt(updates, 0).reload();
    expect(reloadPage).not.toHaveBeenCalled();

    options().onNeedReload();
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it('reloads once when the plugin reports the takeover twice', () => {
    const { options, updates, reloadPage } = setup();
    options().onNeedRefresh();
    void elementAt(updates, 0).reload();

    options().onNeedReload();
    options().onNeedReload();
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it('keeps the page when another tab took the new version into control', () => {
    const { options, reloadPage } = setup();
    options().onNeedRefresh();
    options().onNeedReload();
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it('reloads on its own once another tab has taken the new version into control', async () => {
    const { options, updates, applyUpdate, reloadPage } = setup();
    options().onNeedRefresh();
    options().onNeedReload();

    await elementAt(updates, 0).reload();
    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(applyUpdate).not.toHaveBeenCalled();
  });

  it('warns once and hands out no update when registration fails', () => {
    const { options, updates, warn } = setup();
    const error = new Error('SecurityError');
    options().onRegisterError(error);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      'Offline support is unavailable:',
      error,
    );
    expect(updates).toEqual([]);
  });

  it('warns on the console by default', () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      let options: Options | undefined;
      watchForUpdates(
        (given) => {
          options = given;
          return () => Promise.resolve();
        },
        () => {},
      );
      const error = new Error('blocked');
      defined(options, 'the registration options').onRegisterError(error);
      expect(consoleWarn).toHaveBeenCalledExactlyOnceWith(
        'Offline support is unavailable:',
        error,
      );
    } finally {
      consoleWarn.mockRestore();
    }
  });
});
