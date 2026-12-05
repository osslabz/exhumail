const SEARCH_RADIUS_SECONDS = 36 * 3600;
// The longest fall back across midnight is 3 h and transitions are at least 167 h apart, so the probe never reaches an earlier one.
const LONGEST_MIDNIGHT_FALL_BACK_SECONDS = 3 * 3600;

const wallClockFormats = new Map<string, Intl.DateTimeFormat>();

function wallClockFormatIn(timeZone: string): Intl.DateTimeFormat {
  let format = wallClockFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hourCycle: 'h23',
    });
    wallClockFormats.set(timeZone, format);
  }
  return format;
}

/** The date and time the clocks in the zone show, counted in seconds as if it were UTC. */
function wallClockSeconds(
  seconds: number,
  format: Intl.DateTimeFormat,
): number {
  const parts = format.formatToParts(seconds * 1000);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value);
  const wallClock = new Date(0);
  wallClock.setUTCFullYear(part('year'), part('month') - 1, part('day'));
  wallClock.setUTCHours(part('hour'), part('minute'), part('second'));
  return wallClock.getTime() / 1000;
}

export interface CalendarDay {
  year: number;
  month: number;
  day: number;
}

/** Epoch seconds of the first second whose calendar date in `timeZone` is the given day or later; a skipped day starts with the next. */
export function startOfLocalDay(
  { year, month, day }: CalendarDay,
  timeZone: string,
): number {
  if (!timeZone) throw new RangeError('A time zone is required');
  // `Date.UTC` would map years below 100 into the 1900s.
  const midnightDate = new Date(0);
  midnightDate.setUTCFullYear(year, month - 1, day);
  const midnight = midnightDate.getTime() / 1000;
  const format = wallClockFormatIn(timeZone);
  const isOnOrAfterDay = (seconds: number) =>
    wallClockSeconds(seconds, format) >= midnight;
  let before = midnight - SEARCH_RADIUS_SECONDS;
  let onOrAfter = midnight + SEARCH_RADIUS_SECONDS;
  while (onOrAfter - before > 1) {
    const middle = Math.floor((before + onOrAfter) / 2);
    if (isOnOrAfterDay(middle)) onOrAfter = middle;
    else before = middle;
  }
  // A fall back across midnight starts the day twice, and the search may find the second start.
  const beforeFallBack = onOrAfter - LONGEST_MIDNIGHT_FALL_BACK_SECONDS;
  const firstMidnight =
    midnight - (wallClockSeconds(beforeFallBack, format) - beforeFallBack);
  return firstMidnight < onOrAfter && isOnOrAfterDay(firstMidnight)
    ? firstMidnight
    : onOrAfter;
}
