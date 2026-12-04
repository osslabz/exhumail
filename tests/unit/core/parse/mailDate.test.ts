import { describe, expect, it } from 'vitest';
import {
  parseMailDate,
  plausibleDate,
  receivedDate,
} from '../../../../src/core/parse/mailDate.ts';

describe('parseMailDate', () => {
  it.each([
    ['Mon, 4 Jan 1999 10:00:00 +0100', 915440400],
    ['4 Jan 1999 10:00:00 +0100', 915440400],
    ['Monday, 4 Jan 1999 10:00:00 +0100', 915440400],
    ['Mon, 04 Jan 1999 10:00:00 +0100', 915440400],
    ['mon,  4  JAN  1999  10:00:00  +0100', 915440400],
    ['Mon, 4 January 1999 10:00:00 +0100', 915440400],
    ['Mon, 4 Jan 1999 10:00:00 MET', 915440400],
    ['Mon, 4 Jan 1999 10:00:00 CET', 915440400],
    ['Mon, 4 Jan 1999 10:00:00 MEZ', 915440400],
    ['Mon, 5 Jul 1999 10:00:00 MEST', 931161600],
    ['Mon, 5 Jul 1999 10:00:00 CEST', 931161600],
    ['Mon, 5 Jul 1999 10:00:00 MESZ', 931161600],
    ['Mon, 4 Jan 1999 10:00:00 +0100 CET', 915440400],
    ['Mon, 4 Jan 1999 10:00:00 +0100 (CET)', 915440400],
    ['Mon, 4 Jan 1999 10:00:00 +0000 CET', 915444000],
    ['Mon, 4 Jan 1999 10.00.00 +0100', 915440400],
    ['Mon, 4 Jan 1999 10:00 +0100', 915440400],
    ['Mon, 4 Jan 1999 00:00:00 +0100', 915404400],
    ['Mon, 4 Jan 1999 10:00:00 +01:00', 915440400],
    ['Mon, 4 Jan 1999 10:00:00 +0430', 915427800],
    ['Mon, 4 Jan 1999 10:00:00 -0500', 915462000],
    ['Mon, 4 Jan 1999 10:00:00 EST', 915462000],
    ['Mon, 5 Jul 1999 10:00:00 EDT', 931183200],
    ['Mon, 4 Jan 1999 10:00:00 PST', 915472800],
    ['Mon, 4 Jan 1999 10:00:00 JST', 915411600],
    ['Mon, 4 Jan 1999 10:00:00 GMT', 915444000],
    ['Mon, 4 Jan 1999 10:00:00 UT', 915444000],
    ['Mon, 4 Jan 1999 10:00:00 Z', 915444000],
    ['Mon, 4 Jan 1999 10:00:00', 915444000],
    ['Mon, 4 Jan 1999 10:00:00 XYZ', 915444000],
    ['Mon, 4 Jan 99 10:00:00 +0100', 915440400],
    ['Mon, 4 Jan 49 10:00:00 +0000', 2493367200],
    ['Wed, 4 Jan 50 10:00:00 +0000', -630856800],
    ['Mon, 3 Jan 100 10:00:00 +0100', 946890000],
    ['Tue, 2 Jan 101 10:00:00 GMT', 978429600],
    ['Monday, 04-Jan-99 10:00:00 GMT', 915444000],
    [
      'Mon (Monday), 4 (day) Jan 1999 10:00:00 (local (nested)) +0100',
      915440400,
    ],
    ['Thu, 31 Dec 1998 23:59:60 +0000', 915148800],
    ['Mon Jan  4 10:00:00 1999', 915444000],
    ['Mon Jan  4 10:00:00 CET 1999', 915440400],
    ['Mon Aug 14 11:23 2017', 1502709780],
    ['14 Aug 2017 11:23:45', 1502709825],
    ['Mon, 1 Jan 1900 00:00:00 +0000', -2208988800],
    ['Mon, 4 Jan 1999 10:00:00 +0100)', 915440400],
    ['Mon, 4 Jan 1999 10:00:00 (CET) +0100)', 915440400],
    ['Mon, 4 Jan 1999 10:00:00 GMT+0100', 915440400],
    ['Mon, 4 Jan 1999 10:00:00 UTC+01:00', 915440400],
    ['Mon, 4 Jan 1999 10:00:00 GMT-0500', 915462000],
    ['(x \\) y) Mon, 4 Jan 1999 10:00:00 +0100', 915440400],
    ['Tue, 4 Jan 1950 10:00:00 +0000', -630856800],
  ])('reads %j as %s', (text, expected) => {
    expect(parseMailDate(text)).toBe(expected);
  });

  it.each([
    '',
    'garbage',
    'Mon, 4 Jan 1999',
    'Mon, 31 Feb 1999 10:00:00 +0000',
    'Mon, 4 Foo 1999 10:00:00 +0000',
    'Mon, 4 Jan 1999 24:00:00 +0000',
    'Mon, 4 Jan 1999 10:60:00 +0000',
    'Mon, 4 Jan 1999 10:00:61 +0000',
    'Mon, 4 Jan 0099 10:00:00 +0000',
    'Mon, 4 Jan 1999 10:00:00 +2400',
    'Sat Jan  3 01:05:34',
    '1999-01-04T10:00:00Z',
    '(unclosed 4 Jan 1999 10:00:00 +0000',
  ])('reads %j as undefined', (text) => {
    expect(parseMailDate(text)).toBeUndefined();
  });
});

describe('receivedDate', () => {
  it.each([
    ['from a.example by b.example; Mon, 4 Jan 1999 10:00:00 +0100', 915440400],
    [
      'from a (b; c) by d with SMTP id x; Mon, 4 Jan 1999 10:00:00 +0100 (CET)',
      915440400,
    ],
    ['from a.example by b.example', undefined],
    ['from a.example by b.example; not a date', undefined],
  ])('reads %j as %s', (value, expected) => {
    expect(receivedDate(value)).toBe(expected);
  });
});

describe('plausibleDate', () => {
  it.each([
    { seconds: 0, expected: 0 },
    { seconds: 1552636800, expected: 1552636800 },
    { seconds: 4102444799, expected: 4102444799 },
    { seconds: -1, expected: null },
    { seconds: 4102444800, expected: null },
    { seconds: undefined, expected: null },
  ])('maps $seconds to $expected', ({ seconds, expected }) => {
    expect(plausibleDate(seconds) ?? null).toBe(expected);
  });
});
