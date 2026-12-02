const DELETED_SUFFIX = ' (deleted)';

const HEADING = /^(?:In (\d+) folders|(\d+) copies in (\d+) (folder|folders))$/;

/** The reader's copy count `n` of a message that the list marks `×n`: a marker, a heading and one button per copy must all agree. */
export function copiesAgree(
  marker: string,
  heading: string,
  buttonTexts: readonly string[],
): boolean {
  const copies = buttonTexts.length;
  const folders = new Set(
    buttonTexts.map((text) =>
      text.endsWith(DELETED_SUFFIX)
        ? text.slice(0, -DELETED_SUFFIX.length)
        : text,
    ),
  ).size;
  if (marker !== `×${copies}`) return false;
  const match = HEADING.exec(heading);
  if (!match) return false;
  const [, spread, total, distinct, word] = match;
  if (spread !== undefined) {
    return Number(spread) === folders && folders === copies;
  }
  return (
    Number(total) === copies &&
    Number(distinct) === folders &&
    folders < copies &&
    word === (folders === 1 ? 'folder' : 'folders')
  );
}
