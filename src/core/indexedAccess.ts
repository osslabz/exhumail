/** An element whose index the caller has already reasoned to be in bounds. */
export function elementAt<T>(items: ArrayLike<T>, index: number): T {
  if (!Number.isInteger(index) || index < 0 || index >= items.length) {
    throw new RangeError(`index ${index} is outside 0..${items.length - 1}`);
  }
  // T may include undefined, so the value cannot be narrowed by checking it.
  return items[index] as T;
}

/** A capture group that the pattern's structure guarantees took part in the match. */
export function capture(match: RegExpExecArray, group: number): string {
  const value = match[group];
  if (value === undefined) {
    throw new Error(`capture group ${group} did not take part in the match`);
  }
  return value;
}
