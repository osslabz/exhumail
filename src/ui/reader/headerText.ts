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
