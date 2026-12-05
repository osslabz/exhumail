import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lastOpenedLines } from '../../../../src/ui/start/sameNamedArchives.ts';

const zoneBefore = process.env.TZ;

beforeAll(() => {
  process.env.TZ = 'Europe/Berlin';
});

afterAll(() => {
  if (zoneBefore === undefined) delete process.env.TZ;
  else process.env.TZ = zoneBefore;
});

const at = (day: number, hours = 12, minutes = 0) =>
  new Date(2026, 11, day, hours, minutes).getTime();

describe('lastOpenedLines', () => {
  it('names the day for every archive whose folder name another one has', () => {
    expect(
      lastOpenedLines(
        [
          { id: 'mail', rootName: 'Mail', lastOpenedAt: at(3) },
          { id: 'alpha', rootName: 'alpha', lastOpenedAt: at(3) },
          { id: 'mail-2', rootName: 'Mail', lastOpenedAt: at(4) },
        ],
        'en-GB',
      ),
    ).toEqual(
      new Map([
        ['mail', 'Last opened 3 Dec 2026'],
        ['mail-2', 'Last opened 4 Dec 2026'],
      ]),
    );
  });

  it('is empty when every name is unique', () => {
    expect(
      lastOpenedLines(
        [
          { id: 'mail', rootName: 'Mail', lastOpenedAt: at(3) },
          { id: 'alpha', rootName: 'alpha', lastOpenedAt: at(4) },
        ],
        'en-GB',
      ),
    ).toEqual(new Map());
  });

  it('tells names apart by case, as the list shows them', () => {
    expect(
      lastOpenedLines(
        [
          { id: 'mail', rootName: 'Mail', lastOpenedAt: at(3) },
          { id: 'mail-2', rootName: 'mail', lastOpenedAt: at(4) },
        ],
        'en-GB',
      ),
    ).toEqual(new Map());
  });

  it('compares names in the form the list shows them', () => {
    expect(
      lastOpenedLines(
        [
          { id: 'marz', rootName: 'M\u00e4rz', lastOpenedAt: at(3) },
          { id: 'marz-2', rootName: 'Ma\u0308rz', lastOpenedAt: at(4) },
        ],
        'en-GB',
      ),
    ).toEqual(
      new Map([
        ['marz', 'Last opened 3 Dec 2026'],
        ['marz-2', 'Last opened 4 Dec 2026'],
      ]),
    );
  });

  it('adds hours and minutes where same-named archives share the day', () => {
    expect(
      lastOpenedLines(
        [
          { id: 'mail', rootName: 'Mail', lastOpenedAt: at(4, 14, 5) },
          { id: 'mail-2', rootName: 'Mail', lastOpenedAt: at(4, 9, 30) },
          { id: 'mail-3', rootName: 'Mail', lastOpenedAt: at(3, 9, 30) },
        ],
        'en-GB',
      ),
    ).toEqual(
      new Map([
        ['mail', 'Last opened 4 Dec 2026, 14:05'],
        ['mail-2', 'Last opened 4 Dec 2026, 09:30'],
        ['mail-3', 'Last opened 3 Dec 2026'],
      ]),
    );
  });

  it('compares and names local days, not UTC ones', () => {
    expect(
      lastOpenedLines(
        [
          {
            id: 'mail',
            rootName: 'Mail',
            lastOpenedAt: Date.UTC(2026, 11, 3, 23, 30),
          },
          {
            id: 'mail-2',
            rootName: 'Mail',
            lastOpenedAt: Date.UTC(2026, 11, 4, 10, 0),
          },
          {
            id: 'mail-3',
            rootName: 'Mail',
            lastOpenedAt: Date.UTC(2026, 11, 3, 10, 0),
          },
        ],
        'en-GB',
      ),
    ).toEqual(
      new Map([
        ['mail', 'Last opened 4 Dec 2026, 00:30'],
        ['mail-2', 'Last opened 4 Dec 2026, 11:00'],
        ['mail-3', 'Last opened 3 Dec 2026'],
      ]),
    );
  });

  it('leaves out a day it cannot show', () => {
    expect(
      lastOpenedLines(
        [
          { id: 'mail', rootName: 'Mail', lastOpenedAt: Number.NaN },
          { id: 'mail-2', rootName: 'Mail', lastOpenedAt: at(4) },
        ],
        'en-GB',
      ),
    ).toEqual(new Map([['mail-2', 'Last opened 4 Dec 2026']]));
  });
});
