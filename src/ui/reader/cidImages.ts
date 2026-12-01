import type { ViewAttachment } from '../../core/parse/readMessage';

const IMAGE_MIME_TYPE = /^image\/[a-z0-9.+-]+$/i;
const CID_URL = /^cid:/i;
const BASE64_CHUNK = 0x8000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

function withoutBrackets(contentId: string): string {
  return contentId.trim().replace(/^<|>$/g, '');
}

function base64Of(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, offset + BASE64_CHUNK),
    );
  }
  return btoa(binary);
}

function isReferenced(contentId: string, html: string): boolean {
  return (
    html.includes(contentId) || html.includes(encodeURIComponent(contentId))
  );
}

/** Content id without angle brackets to a `data:` URI, for the image parts of at most 10 MB that `html` refers to. */
export function cidImageUris(
  attachments: readonly ViewAttachment[],
  html: string,
): Map<string, string> {
  const images = new Map<string, string>();
  for (const { contentId, mimeType, content } of attachments) {
    if (!contentId || !IMAGE_MIME_TYPE.test(mimeType)) continue;
    const id = withoutBrackets(contentId);
    if (content.length <= MAX_IMAGE_BYTES && isReferenced(id, html)) {
      images.set(id, `data:${mimeType};base64,${base64Of(content)}`);
    }
  }
  return images;
}

export function resolveCidUrl(
  url: string,
  images: ReadonlyMap<string, string>,
): string | undefined {
  const trimmed = url.trim();
  if (!CID_URL.test(trimmed)) return undefined;
  try {
    return images.get(withoutBrackets(decodeURIComponent(trimmed.slice(4))));
  } catch {
    return undefined;
  }
}
