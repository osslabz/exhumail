export const MESSAGE_FRAME_SANDBOX =
  'allow-popups allow-popups-to-escape-sandbox';

export interface MessageDocumentParts {
  head: string;
  body: string;
  /** Declarations standing in for the source body's bgcolor, text, background and style; '' for none. */
  bodyStyle: string;
}

export function messageFrameCsp(allowRemoteImages: boolean): string {
  const images = allowRemoteImages ? 'data: http: https:' : 'data:';
  return `default-src 'none'; img-src ${images}; style-src 'unsafe-inline'; font-src data:`;
}

function bodyStartTag(bodyStyle: string): string {
  if (bodyStyle === '') return '<body>';
  const attribute = bodyStyle.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  return `<body style="${attribute}">`;
}

export function messageDocument(
  { head, body, bodyStyle }: MessageDocumentParts,
  options: { allowRemoteImages: boolean },
): string {
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    `<meta http-equiv="Content-Security-Policy" content="${messageFrameCsp(options.allowRemoteImages)}">` +
    // The policy leaves DNS prefetch of link hosts open, which may tell a resolver the mail was opened.
    '<meta http-equiv="x-dns-prefetch-control" content="off">' +
    '<meta name="color-scheme" content="light">' +
    `${head}</head>${bodyStartTag(bodyStyle)}${body}</body></html>`
  );
}
