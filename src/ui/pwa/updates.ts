export interface PendingUpdate {
  reload(): Promise<void>;
}

export type RegisterServiceWorker = (options: {
  onNeedRefresh: () => void;
  onRegisterError: (error: unknown) => void;
}) => () => Promise<void>;

/** onNeedRefresh hands out an update whose reload() calls the function registerSW returned; a failed registration logs one warning. */
export function watchForUpdates(
  register: RegisterServiceWorker,
  onUpdate: (update: PendingUpdate) => void,
  warn: (message: string, error: unknown) => void = console.warn,
): void {
  const applyUpdate = register({
    onNeedRefresh: () => onUpdate({ reload: () => applyUpdate() }),
    onRegisterError: (error) => warn('Offline support is unavailable:', error),
  });
}
