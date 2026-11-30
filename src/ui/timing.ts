export interface Cancellable<A extends unknown[]> {
  (...args: A): void;
  cancel(): void;
}

export function debounce<A extends unknown[]>(
  fn: (...args: A) => void,
  delayMs: number,
): Cancellable<A> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const debounced = (...args: A) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      fn(...args);
    }, delayMs);
  };
  debounced.cancel = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  return debounced;
}

export function throttle<A extends unknown[]>(
  fn: (...args: A) => void,
  intervalMs: number,
): Cancellable<A> {
  let cooldown: ReturnType<typeof setTimeout> | undefined;
  let trailing: { args: A } | undefined;

  const run = (args: A) => {
    fn(...args);
    cooldown = setTimeout(() => {
      cooldown = undefined;
      const queued = trailing;
      trailing = undefined;
      if (queued) run(queued.args);
    }, intervalMs);
  };

  const throttled = (...args: A) => {
    if (cooldown === undefined) run(args);
    else trailing = { args };
  };
  throttled.cancel = () => {
    clearTimeout(cooldown);
    cooldown = undefined;
    trailing = undefined;
  };
  return throttled;
}
