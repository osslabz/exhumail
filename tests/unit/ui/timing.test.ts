import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { debounce, throttle } from '../../../src/ui/timing.ts';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('debounce', () => {
  it('calls once with the last arguments after the delay', () => {
    const fn = vi.fn();
    const debounced = debounce(fn, 200);
    debounced('a');
    vi.advanceTimersByTime(100);
    debounced('b');
    vi.advanceTimersByTime(100);
    debounced('c');
    vi.advanceTimersByTime(199);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledExactlyOnceWith('c');
  });

  it('cancel drops the pending call', () => {
    const fn = vi.fn();
    const debounced = debounce(fn, 200);
    debounced();
    debounced.cancel();
    vi.advanceTimersByTime(1000);
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('throttle', () => {
  it('calls at once, then once per interval', () => {
    const fn = vi.fn();
    const throttled = throttle(fn, 2000);
    throttled('first');
    expect(fn).toHaveBeenCalledExactlyOnceWith('first');
    vi.advanceTimersByTime(500);
    throttled('second');
    vi.advanceTimersByTime(1000);
    throttled('third');
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith('third');
    vi.advanceTimersByTime(10_000);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('calls at once again after a quiet interval', () => {
    const fn = vi.fn();
    const throttled = throttle(fn, 2000);
    throttled(1);
    vi.advanceTimersByTime(2000);
    throttled(2);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('cancel drops the pending call and allows a leading call', () => {
    const fn = vi.fn();
    const throttled = throttle(fn, 2000);
    throttled(1);
    throttled(2);
    throttled.cancel();
    vi.advanceTimersByTime(5000);
    expect(fn).toHaveBeenCalledTimes(1);
    throttled(3);
    expect(fn).toHaveBeenLastCalledWith(3);
  });
});
