export interface PendingUpdate {
  reload(): Promise<void>;
}

export type RegisterServiceWorker = (options: {
  onNeedRefresh: () => void;
  onNeedReload: () => void;
  onRegisterError: (error: unknown) => void;
}) => () => Promise<void>;

/**
 * onNeedRefresh hands out an update whose reload() calls the function registerSW returned; a failed registration logs one warning.
 * Only a tab whose reload() was called reloads when the new version takes control, so other tabs keep their work and their notice.
 */
export function watchForUpdates(
  register: RegisterServiceWorker,
  onUpdate: (update: PendingUpdate) => void,
  warn: (message: string, error: unknown) => void = console.warn,
  reloadPage: () => void = () => location.reload(),
): void {
  let reloadRequested = false;
  let newVersionInControl = false;
  const applyUpdate = register({
    onNeedRefresh: () =>
      onUpdate({
        async reload() {
          // The worker no longer waits, so applyUpdate would do nothing.
          if (newVersionInControl) return reloadPage();
          reloadRequested = true;
          await applyUpdate();
        },
      }),
    onNeedReload: () => {
      newVersionInControl = true;
      if (!reloadRequested) return;
      reloadRequested = false;
      reloadPage();
    },
    onRegisterError: (error) => warn('Offline support is unavailable:', error),
  });
}
