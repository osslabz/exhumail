export const LIST_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  hour: '2-digit',
  minute: '2-digit',
};
export const LIST_DATE_FORMAT: Intl.DateTimeFormatOptions = {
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

type Seconds = number | null | undefined;

const toDate = (seconds: number) => new Date(seconds * 1000);

const isSameLocalDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

export function formatListDate(
  seconds: Seconds,
  now: Date,
  locale?: string,
): string {
  if (seconds == null) return '';
  const date = toDate(seconds);
  const format = isSameLocalDay(date, now)
    ? LIST_TIME_FORMAT
    : LIST_DATE_FORMAT;
  return new Intl.DateTimeFormat(locale, format).format(date);
}

export function formatLongDate(seconds: Seconds, locale?: string): string {
  if (seconds == null) return '';
  return new Intl.DateTimeFormat(locale, LONG_DATE_FORMAT).format(
    toDate(seconds),
  );
}

export function isoDate(seconds: Seconds): string {
  return seconds == null ? '' : toDate(seconds).toISOString();
}
