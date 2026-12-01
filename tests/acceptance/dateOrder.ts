/** `dates` are the ISO dates of the first rows, `''` for a row without one. */
export function isOldestFirst(
  dates: readonly string[],
  expectedRows: number,
): boolean {
  if (dates.length < expectedRows) return false;
  let previous = -Infinity;
  let sawEmpty = false;
  for (const date of dates) {
    if (date === '') {
      sawEmpty = true;
      continue;
    }
    const time = Date.parse(date);
    if (sawEmpty || time < previous) return false;
    previous = time;
  }
  return true;
}
