import type { ArchiveRecord } from '../rememberedArchives/archiveStore';
import { formatDay, formatDayAndTime } from '../text/formatDate';

type ListedArchive = Pick<ArchiveRecord, 'id' | 'rootName' | 'lastOpenedAt'>;

/** When each archive whose shown folder name another one also has was last opened, by id; the time joins a shared day. */
export function lastOpenedLines(
  records: readonly ListedArchive[],
  locale?: string,
): ReadonlyMap<string, string> {
  const lines = new Map<string, string>();
  for (const group of groupedByName(records)) {
    if (group.length < 2) continue;
    const dated = group.map(({ id, lastOpenedAt }) => {
      const date = new Date(lastOpenedAt);
      return { id, date, day: formatDay(date, locale) };
    });
    for (const { id, date, day } of dated) {
      if (day === '') continue;
      const sharesDay = dated.filter((other) => other.day === day).length > 1;
      const when = sharesDay ? formatDayAndTime(date, locale) : day;
      lines.set(id, `Last opened ${when}`);
    }
  }
  return lines;
}

function groupedByName(
  records: readonly ListedArchive[],
): Iterable<ListedArchive[]> {
  const groups = new Map<string, ListedArchive[]>();
  for (const record of records) {
    const name = record.rootName.normalize('NFC');
    groups.set(name, [...(groups.get(name) ?? []), record]);
  }
  return groups.values();
}
