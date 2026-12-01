import type { ViewAttachment } from '../../core/parse/readMessage';

const IMAGE_MIME_TYPE = /^image\/[a-z0-9.+-]+$/i;
const CID_URL = /^cid:/i;
const BASE64_CHUNK = 0x8000;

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

/** Content id without angle brackets to a `data:` URI, for image parts only. */
export function cidImageUris(
  attachments: readonly ViewAttachment[],
): Map<string, string> {
  const images = new Map<string, string>();
  for (const { contentId, mimeType, content } of attachments) {
    if (contentId && IMAGE_MIME_TYPE.test(mimeType)) {
      images.set(
        withoutBrackets(contentId),
        `data:${mimeType};base64,${base64Of(content)}`,
      );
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
