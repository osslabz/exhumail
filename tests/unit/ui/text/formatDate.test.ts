import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  formatDay,
  formatDayAndTime,
  formatListDate,
  formatLongDate,
  isoDate,
  LONG_DATE_FORMAT,
} from '../../../../src/ui/text/formatDate.ts';

const zoneBefore = process.env.TZ;

beforeAll(() => {
  process.env.TZ = 'Europe/Berlin';
});

afterAll(() => {
  if (zoneBefore === undefined) delete process.env.TZ;
  else process.env.TZ = zoneBefore;
});

const seconds = (date: Date) => date.getTime() / 1000;

describe('formatListDate', () => {
  const now = () => new Date(2020, 2, 13, 12, 0);

  it('formats list dates in the given locale', () => {
    const today = seconds(new Date(2020, 2, 13, 7, 0));
    const yesterday = seconds(new Date(2020, 2, 12, 7, 0));
    const yearAgo = seconds(new Date(2019, 2, 13, 7, 0));
    expect(formatListDate(today, now(), 'de-DE')).toBe('07:00');
    expect(formatListDate(yesterday, now(), 'de-DE')).toBe('12.03.2020');
    expect(formatListDate(yearAgo, now(), 'de-DE')).toBe('13.03.2019');
  });

  it('compares local calendar days, not distance', () => {
    const lateYesterday = seconds(new Date(2020, 2, 12, 23, 59));
    const earlyToday = new Date(2020, 2, 13, 0, 1);
    expect(formatListDate(lateYesterday, earlyToday, 'de-DE')).toBe(
      '12.03.2020',
    );
  });

  it('is empty without a date', () => {
    expect(formatListDate(null, now(), 'de-DE')).toBe('');
    expect(formatListDate(undefined, now(), 'de-DE')).toBe('');
  });
});

describe('formatLongDate', () => {
  it('formats the long date with the shared options', () => {
    const date = new Date(2020, 2, 10, 9, 30);
    expect(formatLongDate(seconds(date), 'de-DE')).toBe(
      new Intl.DateTimeFormat('de-DE', LONG_DATE_FORMAT).format(date),
    );
  });

  it('is empty without a date', () => {
    expect(formatLongDate(undefined, 'de-DE')).toBe('');
    expect(formatLongDate(null, 'de-DE')).toBe('');
  });
});

describe('formatDay', () => {
  it('formats the day with its short month and year', () => {
    expect(formatDay(new Date(2026, 11, 4, 23, 59), 'en-GB')).toBe(
      '4 Dec 2026',
    );
    expect(formatDay(new Date(2026, 11, 4, 0, 1), 'en-US')).toBe('Dec 4, 2026');
  });
});

describe('formatDayAndTime', () => {
  it('adds hours and minutes to the day', () => {
    expect(formatDayAndTime(new Date(2026, 11, 4, 9, 5), 'en-GB')).toBe(
      '4 Dec 2026, 09:05',
    );
  });
});

describe('dates outside the valid range', () => {
  const tooFar = 8.64e12 + 1;

  it('render empty instead of throwing', () => {
    expect(formatListDate(tooFar, new Date(), 'de-DE')).toBe('');
    expect(formatLongDate(tooFar, 'de-DE')).toBe('');
    expect(isoDate(tooFar)).toBe('');
    expect(isoDate(-tooFar)).toBe('');
    expect(formatLongDate(Number.NaN, 'de-DE')).toBe('');
    expect(isoDate(Number.POSITIVE_INFINITY)).toBe('');
    expect(formatDay(new Date(tooFar * 1000), 'de-DE')).toBe('');
    expect(formatDay(new Date(Number.NaN), 'de-DE')).toBe('');
    expect(formatDayAndTime(new Date(Number.NaN), 'de-DE')).toBe('');
  });
});

describe('isoDate', () => {
  it('writes ISO datetimes for time elements', () => {
    expect(isoDate(1583832600)).toBe('2020-03-10T09:30:00.000Z');
    expect(isoDate(null)).toBe('');
    expect(isoDate(undefined)).toBe('');
  });
});
