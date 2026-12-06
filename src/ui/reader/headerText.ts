import type { LocationInfo } from '../../worker/api';
import { countLabel } from '../text/countLabel';
import type { AddressRole, ParsedAddress } from '../../core/parse/parseMessage';

export type RecipientRole = 'to' | 'cc';

/** Longer lines collapse; up to this many show in full. */
export const RECIPIENTS_COLLAPSE_ABOVE = 8;
export const RECIPIENTS_SHOWN_COLLAPSED = 5;

export interface RecipientLine {
  /** The addresses shown, joined as formatAddresses joins them. */
  readonly text: string;
  readonly total: number;
  /** True when the line is long enough to collapse. */
  readonly collapsible: boolean;
  /** True when the reader shows every address of a collapsible line. */
  readonly expanded: boolean;
}

export function formatAddresses(
  addresses: readonly ParsedAddress[],
  role: AddressRole,
): string {
  return addresses
    .filter((address) => address.role === role)
    .map(({ name, email }) => (name === '' ? email : `${name} <${email}>`))
    .join(', ');
}

export function recipientLine(
  addresses: readonly ParsedAddress[],
  role: RecipientRole,
  expanded: boolean,
): RecipientLine {
  const own = addresses.filter((address) => address.role === role);
  const collapsible = own.length > RECIPIENTS_COLLAPSE_ABOVE;
  const shown =
    collapsible && !expanded ? own.slice(0, RECIPIENTS_SHOWN_COLLAPSED) : own;
  return {
    text: formatAddresses(shown, role),
    total: own.length,
    collapsible,
    expanded,
  };
}

export function copiesHeading(
  locations: readonly Pick<LocationInfo, 'folderPath'>[],
): string {
  const folders = new Set(locations.map(({ folderPath }) => folderPath)).size;
  return folders === locations.length
    ? `In ${folders} folders`
    : `${locations.length} copies in ${countLabel(folders, 'folder', 'folders')}`;
}
