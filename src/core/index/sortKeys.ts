import { foldCaseAndDiacritics } from '../foldCase';

function foldedOrNull(value: string): string | null {
  const folded = foldCaseAndDiacritics(value).trim();
  return folded === '' ? null : folded;
}

/** The sender the list shows, the name or else the address, folded for sorting; null when both are blank. */
export function senderSortKey(
  fromName: string,
  fromEmail: string,
): string | null {
  return foldedOrNull(fromName) ?? foldedOrNull(fromEmail);
}

/** The subject folded for sorting; null when blank. */
export function subjectSortKey(subject: string): string | null {
  return foldedOrNull(subject);
}
