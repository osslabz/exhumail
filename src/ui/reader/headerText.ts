import type { LocationInfo } from '../../worker/api';
import { countLabel } from '../text/countLabel';
import type { AddressRole, ParsedAddress } from '../../core/parse/parseMessage';

export function formatAddresses(
  addresses: readonly ParsedAddress[],
  role: AddressRole,
): string {
  return addresses
    .filter((address) => address.role === role)
    .map(({ name, email }) => (name === '' ? email : `${name} <${email}>`))
    .join(', ');
}

export function copiesHeading(
  locations: readonly Pick<LocationInfo, 'folderPath'>[],
): string {
  const folders = new Set(locations.map(({ folderPath }) => folderPath)).size;
  return folders === locations.length
    ? `In ${folders} folders`
    : `${locations.length} copies in ${countLabel(folders, 'folder', 'folders')}`;
}
