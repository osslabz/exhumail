import { describe, expect, it } from 'vitest';
import { startOfLocalDay } from '../../../../src/core/query/localDay';

describe('startOfLocalDay', () => {
  it.each([
    ['UTC', 2020, 1, 1, 1577836800],
    ['Europe/Berlin', 2020, 1, 1, 1577833200],
    ['America/New_York', 2020, 3, 1, 1583038800],
    ['Europe/Berlin', 2020, 3, 29, 1585436400],
    ['Europe/Berlin', 2020, 3, 30, 1585519200],
    ['Europe/Berlin', 2020, 10, 25, 1603576800],
    ['Europe/Berlin', 2020, 10, 26, 1603666800],
    ['America/Sao_Paulo', 2018, 11, 4, 1541300400], // midnight does not exist
    ['America/Sao_Paulo', 2019, 2, 17, 1550372400], // the hour before midnight repeats
    ['Australia/Lord_Howe', 2020, 4, 5, 1586005200], // half-hour change
    ['Pacific/Apia', 2011, 12, 30, 1325239200], // skipped day
    ['Pacific/Apia', 2011, 12, 31, 1325239200],
    ['America/St_Johns', 2010, 11, 7, 1289097000], // falls back across midnight
    ['America/St_Johns', 2010, 11, 8, 1289187000],
    ['America/St_Johns', 1988, 10, 30, 594178200], // falls back two hours
    ['America/Moncton', 2006, 10, 29, 1162090800],
    ['Antarctica/Casey', 2010, 3, 5, 1267707600], // falls back three hours
    ['Antarctica/Casey', 2010, 3, 6, 1267804800],
  ])('starts %s %i-%i-%i at %i', (zone, year, month, day, seconds) => {
    expect(startOfLocalDay({ year, month, day }, zone)).toBe(seconds);
  });

  it('gives Berlin a 23-hour and a 25-hour day', () => {
    const length = (m: number, d: number) =>
      startOfLocalDay({ year: 2020, month: m, day: d + 1 }, 'Europe/Berlin') -
      startOfLocalDay({ year: 2020, month: m, day: d }, 'Europe/Berlin');
    expect(length(3, 29)).toBe(23 * 3600);
    expect(length(10, 25)).toBe(25 * 3600);
  });

  it.each([undefined as unknown as string, ''])(
    'refuses the time zone %j',
    (zone) => {
      expect(() =>
        startOfLocalDay({ year: 2020, month: 1, day: 1 }, zone),
      ).toThrow(new RangeError('A time zone is required'));
    },
  );

  it('keeps years below 100 in the first century', () => {
    const first = new Date(0);
    first.setUTCFullYear(50, 0, 1);
    expect(startOfLocalDay({ year: 50, month: 1, day: 1 }, 'UTC')).toBe(
      first.getTime() / 1000,
    );
  });
});
