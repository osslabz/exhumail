import { describe, expect, it, vi } from 'vitest';
import {
  watchForUpdates,
  type PendingUpdate,
  type RegisterServiceWorker,
} from '../../../../src/ui/pwa/updates.ts';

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
  watchForUpdates(register, (update) => updates.push(update), warn);
  return {
    register,
    applyUpdate,
    updates,
    warn,
    finishReload: () => finishReload(),
    options: () => options!,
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
    const reloading = updates[0].reload().then(() => (settled = true));
    expect(applyUpdate).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(settled).toBe(false);

    finishReload();
    await reloading;
    expect(settled).toBe(true);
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
      options!.onRegisterError(error);
      expect(consoleWarn).toHaveBeenCalledExactlyOnceWith(
        'Offline support is unavailable:',
        error,
      );
    } finally {
      consoleWarn.mockRestore();
    }
  });
});
