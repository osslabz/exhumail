/** The row whose Reopen takes focus once `removedId` leaves the list: the next, else the previous, else undefined. */
export function focusAfterRemoval(
  ids: readonly string[],
  removedId: string,
): string | undefined {
  const index = ids.indexOf(removedId);
  return ids[index + 1] ?? (index > 0 ? ids[index - 1] : undefined);
}
