const LIST_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  hour: '2-digit',
  minute: '2-digit',
};
const LIST_DATE_FORMAT: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
};
export const LONG_DATE_FORMAT: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
};

const DAY_FORMAT: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
};
const DAY_AND_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  ...DAY_FORMAT,
  hour: '2-digit',
  minute: '2-digit',
};

type Seconds = number | null | undefined;

const formatters = new WeakMap<
  Intl.DateTimeFormatOptions,
  Map<string, Intl.DateTimeFormat>
>();

function formatterFor(
  locale: string | undefined,
  options: Intl.DateTimeFormatOptions,
) {
  let byLocale = formatters.get(options);
  if (!byLocale) {
    byLocale = new Map<string, Intl.DateTimeFormat>();
    formatters.set(options, byLocale);
  }
  const key = locale ?? '';
  let formatter = byLocale.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options);
    byLocale.set(key, formatter);
  }
  return formatter;
}

/** Undefined when the date is absent or outside what `Date` can represent. */
function toDate(seconds: Seconds): Date | undefined {
  if (seconds == null) return undefined;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

const isSameLocalDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

export function formatListDate(
  seconds: Seconds,
  now: Date,
  locale?: string,
): string {
  const date = toDate(seconds);
  if (!date) return '';
  const format = isSameLocalDay(date, now)
    ? LIST_TIME_FORMAT
    : LIST_DATE_FORMAT;
  return formatterFor(locale, format).format(date);
}

export function formatLongDate(seconds: Seconds, locale?: string): string {
  const date = toDate(seconds);
  return date ? formatterFor(locale, LONG_DATE_FORMAT).format(date) : '';
}

/** The local day of `date`, such as "4 Dec 2026" in British English; empty for an invalid date. */
export function formatDay(date: Date, locale?: string): string {
  return formatValid(date, DAY_FORMAT, locale);
}

/** The local day and time of `date`, such as "4 Dec 2026, 14:05" in British English; empty for an invalid date. */
export function formatDayAndTime(date: Date, locale?: string): string {
  return formatValid(date, DAY_AND_TIME_FORMAT, locale);
}

function formatValid(
  date: Date,
  options: Intl.DateTimeFormatOptions,
  locale: string | undefined,
): string {
  return Number.isNaN(date.getTime())
    ? ''
    : formatterFor(locale, options).format(date);
}

/** The zone the list shows dates in, so date filters cut days where the list does. */
export function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function isoDate(seconds: Seconds): string {
  return toDate(seconds)?.toISOString() ?? '';
}
