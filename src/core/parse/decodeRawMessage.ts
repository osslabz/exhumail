/** Bytes of a message the source view decodes. */
export const RAW_SOURCE_LIMIT = 5_000_000;

export interface RawSource {
  text: string;
  truncated: boolean;
}

function decodeUtf8(bytes: Uint8Array, truncated: boolean): string | undefined {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  try {
    // Streaming drops an incomplete sequence at the cut instead of rejecting it.
    return decoder.decode(bytes, { stream: truncated });
  } catch {
    return undefined;
  }
}

/** Picks one charset for the whole source, from the first `limit` bytes. */
export function decodeRawMessage(bytes: Uint8Array, limit: number): RawSource {
  const truncated = bytes.byteLength > limit;
  const shown = truncated ? bytes.subarray(0, limit) : bytes;
  const text =
    decodeUtf8(shown, truncated) ??
    new TextDecoder('windows-1252', { ignoreBOM: true }).decode(shown);
  return { text, truncated };
}
