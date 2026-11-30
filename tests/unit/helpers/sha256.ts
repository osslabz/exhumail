import type { HashFunction } from '../../../src/core/parse/contentHash';

export const sha256: HashFunction = (data) =>
  crypto.subtle.digest('SHA-256', data);
