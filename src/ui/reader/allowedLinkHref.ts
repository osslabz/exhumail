const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:']);

/** The parsed form of an absolute web, mail or phone URL, or undefined to drop the link. */
export function allowedLinkHref(value: string): string | undefined {
  let url: URL;
  try {
    // No base: a relative link would otherwise resolve against the app's own origin.
    url = new URL(value);
  } catch {
    return undefined;
  }
  return LINK_PROTOCOLS.has(url.protocol) ? url.href : undefined;
}
