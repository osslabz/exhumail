export const MESSAGE_FRAME_SANDBOX =
  'allow-popups allow-popups-to-escape-sandbox';

export type TextDirection = 'ltr' | 'rtl' | 'auto';

export interface MessageDocumentParts {
  head: string;
  body: string;
  /** Declarations standing in for the source body's bgcolor, text, background and style; '' for none. */
  bodyStyle: string;
  /** The direction the source body or html declares, the body's first; '' for none. */
  direction: TextDirection | '';
}

/** Set by the sanitizer on an image whose every source it dropped; the mail cannot set it. */
export const BLOCKED_IMAGE_ATTRIBUTE = 'data-blocked';

// :where gives zero specificity, so every rule of the mail wins, even a type selector such as `table img`.
const BLOCKED_IMAGE_STYLE =
  `<style>:where(img[${BLOCKED_IMAGE_ATTRIBUTE}]) {` +
  // The frame cannot read the app's tokens and is always light, so the colors copy the light --pane and --border.
  ' background-color: #f6f8fa;' +
  // Adds no size, and unlike an outline Firefox draws none around an unsized tracker.
  ' box-shadow: inset 0 0 0 1px #d1d9e0; }' +
  // Without alt text an image keeps the size the mail gives it, so a width-only spacer stays 0 tall.
  ` :where(img[${BLOCKED_IMAGE_ATTRIBUTE}][alt]:not([alt=""])) {` +
  // Chromium and Firefox otherwise size an image without a source to its alt text, not to its width and height.
  ' display: inline-block;' +
  // WebKit otherwise takes the alt text's aspect ratio, so a width-only image grows hundreds of pixels tall.
  ' contain: size;' +
  // One line of alt text where the mail sets no size; WebKit draws the text only in a box at least 1.5em tall.
  ' contain-intrinsic-size: auto 8em auto 1.5em; }</style>';

export function messageFrameCsp(allowRemoteImages: boolean): string {
  const images = allowRemoteImages ? 'data: http: https:' : 'data:';
  return `default-src 'none'; img-src ${images}; style-src 'unsafe-inline'; font-src data:`;
}

function bodyStartTag(bodyStyle: string): string {
  if (bodyStyle === '') return '<body>';
  const attribute = bodyStyle.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  return `<body style="${attribute}">`;
}

function rootStartTag(direction: TextDirection | ''): string {
  return direction === '' ? '<html>' : `<html dir="${direction}">`;
}

export function messageDocument(
  { head, body, bodyStyle, direction }: MessageDocumentParts,
  options: { allowRemoteImages: boolean },
): string {
  return (
    `<!doctype html>${rootStartTag(direction)}<head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="${messageFrameCsp(options.allowRemoteImages)}">` +
    // The policy leaves DNS prefetch of link hosts open, which may tell a resolver the mail was opened.
    '<meta http-equiv="x-dns-prefetch-control" content="off">' +
    '<meta name="color-scheme" content="light">' +
    BLOCKED_IMAGE_STYLE +
    `${head}</head>${bodyStartTag(bodyStyle)}${body}</body></html>`
  );
}
