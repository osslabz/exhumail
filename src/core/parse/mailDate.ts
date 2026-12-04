const FIRST_PLAUSIBLE_SECONDS = Date.UTC(1970, 0, 1) / 1000;
const FIRST_IMPLAUSIBLE_SECONDS = Date.UTC(2100, 0, 1) / 1000;

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
const ZONE_HOURS = new Map([
  ['ut', 0],
  ['utc', 0],
  ['gmt', 0],
  ['z', 0],
  ['est', -5],
  ['edt', -4],
  ['cst', -6],
  ['cdt', -5],
  ['mst', -7],
  ['mdt', -6],
  ['pst', -8],
  ['pdt', -7],
  ['wet', 0],
  ['west', 1],
  ['bst', 1],
  ['cet', 1],
  ['cest', 2],
  ['met', 1],
  ['mest', 2],
  ['mez', 1],
  ['mesz', 2],
  ['eet', 2],
  ['eest', 3],
  ['jst', 9],
]);

const RFC_850_DATE = /^(\d{1,2})-([a-z]+)-(\d{1,4})$/i;
const LETTERS = /^[a-z]+$/i;
const DAY = /^\d{1,2}$/;
const YEAR = /^\d{1,4}$/;
const ASCTIME_YEAR = /^\d{4}$/;
const TIME = /^(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?$/;
const NUMERIC_ZONE = /^(?:gmt|utc?)?([+-])(\d{2}):?(\d{2})$/i;

interface DateTokens {
  day: string;
  month: string;
  year: string;
  time: string;
  zones: string[];
}

/** Comments and stray ')' become whitespace; an unclosed comment swallows the rest of the text. */
function withoutComments(text: string): string {
  let depth = 0;
  let quoted = false;
  let result = '';
  for (const char of text) {
    const inComment = depth > 0;
    if (quoted) quoted = false;
    else if (inComment && char === '\\') quoted = true;
    else if (char === '(') depth += 1;
    else if (char === ')' && inComment) depth -= 1;
    result += inComment || depth > 0 || char === ')' ? ' ' : char;
  }
  return result;
}

function tokensOf(text: string): string[] {
  return withoutComments(text)
    .split(/[\s,]+/)
    .filter((token) => token !== '')
    .flatMap((token) => RFC_850_DATE.exec(token)?.slice(1) ?? [token]);
}

const isWeekday = (token: string) =>
  LETTERS.test(token) && WEEKDAYS.includes(token.slice(0, 3).toLowerCase());

function rfcOrder(tokens: string[]): DateTokens {
  const [day = '', month = '', year = '', time = '', ...zones] = tokens;
  return { day, month, year, time, zones };
}

function asctimeOrder(tokens: string[]): DateTokens {
  const [month = '', day = '', time = '', ...rest] = tokens;
  const yearAt = rest.findIndex((token) => ASCTIME_YEAR.test(token));
  return {
    day,
    month,
    year: rest[yearAt] ?? '',
    time,
    zones: rest.filter((_, index) => index !== yearAt),
  };
}

function monthIndex(token: string): number | undefined {
  const name = token.toLowerCase();
  const index = MONTHS.findIndex(
    (month) => name === month || name === month.slice(0, 3),
  );
  return index === -1 ? undefined : index;
}

// Two-digit years pivot at 50; three digits are years since 1900, as Y2K-broken clients wrote them.
function fullYear(digits: string): number | undefined {
  if (!YEAR.test(digits)) return undefined;
  const year = Number(digits);
  if (digits.length <= 2) return year + (year < 50 ? 2000 : 1900);
  if (digits.length === 3) return year + 1900;
  return year < 1900 ? undefined : year;
}

function timeOfDay(token: string): [number, number, number] | undefined {
  const match = TIME.exec(token);
  if (match === null) return undefined;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = Number(match[3] ?? 0);
  return hour <= 23 && minute <= 59 && second <= 60
    ? [hour, minute, second]
    : undefined;
}

// RFC 5322 section 4.3 reads unknown and military zones as UTC.
function zoneOffsetMinutes(zones: string[]): number | undefined {
  const numeric = zones
    .map((token) => NUMERIC_ZONE.exec(token))
    .find((match) => match !== null);
  if (numeric === undefined) {
    const named = zones
      .map((token) => ZONE_HOURS.get(token.toLowerCase()))
      .find((hours) => hours !== undefined);
    return (named ?? 0) * 60;
  }
  const [, sign, hours, minutes] = numeric;
  if (Number(hours) > 23 || Number(minutes) > 59) return undefined;
  return (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes));
}

function secondsOf({
  day,
  month,
  year,
  time,
  zones,
}: DateTokens): number | undefined {
  const monthNumber = monthIndex(month);
  const yearNumber = fullYear(year);
  const clock = timeOfDay(time);
  const offset = zoneOffsetMinutes(zones);
  if (
    !DAY.test(day) ||
    monthNumber === undefined ||
    yearNumber === undefined ||
    clock === undefined ||
    offset === undefined
  ) {
    return undefined;
  }
  const dayNumber = Number(day);
  const midnight = new Date(Date.UTC(yearNumber, monthNumber, dayNumber));
  if (midnight.getUTCDate() !== dayNumber) return undefined;
  return (
    Date.UTC(yearNumber, monthNumber, dayNumber, ...clock) / 1000 - offset * 60
  );
}

/** Unix seconds from an RFC 5322 date, obsolete forms included; never calls Date.parse. */
export function parseMailDate(text: string): number | undefined {
  const tokens = tokensOf(text);
  if (isWeekday(tokens[0] ?? '')) tokens.shift();
  return secondsOf(
    DAY.test(tokens[0] ?? '') ? rfcOrder(tokens) : asctimeOrder(tokens),
  );
}

/** The date after the last ';' of a Received header value. */
export function receivedDate(value: string): number | undefined {
  const separator = value.lastIndexOf(';');
  return separator === -1
    ? undefined
    : parseMailDate(value.slice(separator + 1));
}

/** Mail dates outside 1970 to 2099 are mis-parses or forgeries and would wreck date sorting. */
export function plausibleDate(seconds: number | undefined): number | undefined {
  return seconds !== undefined &&
    seconds >= FIRST_PLAUSIBLE_SECONDS &&
    seconds < FIRST_IMPLAUSIBLE_SECONDS
    ? seconds
    : undefined;
}
