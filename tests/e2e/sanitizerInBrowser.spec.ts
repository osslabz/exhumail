import type { ConsoleMessage, FrameLocator, Page } from '@playwright/test';
import {
  PIXEL_PNG_BASE64,
  REMOTE_ORIGIN,
} from '../../scripts/fixtures/remoteContent';
import {
  BLOCKED_IMAGE_ATTRIBUTE,
  messageDocument,
} from '../../src/ui/reader/messageDocument';
import type { SanitizedHtml } from '../../src/ui/reader/sanitizeMessageHtml';
import { expect, test } from './helpers/fixtures';
import {
  injectMessageFrame,
  routeRemoteContent,
  settleRemoteRequests,
  type RemoteRequests,
} from './helpers/remoteContent';
import { sanitizerBundle } from './helpers/sanitizerBundle';

// bypassCSP also turns off the frame's meta policy, so these tests measure the sanitizer alone.
test.use({ bypassCSP: true });

const R = REMOTE_ORIGIN;

interface Rendered {
  parts: SanitizedHtml;
  frame: FrameLocator;
}

/** Remote requests by vector name, filled by `render`. */
const requests = new Map<string, number>();
let remote: RemoteRequests;

interface RenderOptions {
  allowRemoteImages: boolean;
  highlightTerms?: string[];
}

function sanitizeInPage(
  page: Page,
  html: string,
  options: RenderOptions,
): Promise<SanitizedHtml> {
  return page.evaluate(
    ({ html, options }) => {
      const sanitizer = window.exhumailSanitizer;
      if (!sanitizer) throw new Error('The sanitizer bundle is not loaded');
      return sanitizer.sanitize(html, options);
    },
    { html, options },
  );
}

async function render(
  page: Page,
  html: string,
  options: RenderOptions,
): Promise<Rendered> {
  requests.clear();
  const parts = await sanitizeInPage(page, html, options);
  await page.evaluate(() => document.getElementById('spike-frame')?.remove());
  const frame = await injectMessageFrame(page, messageDocument(parts, options));
  await expect(frame.locator('body')).toBeAttached();
  await settleRemoteRequests(page, remote);
  return { parts, frame };
}

test.beforeEach(async ({ page, appUrl }) => {
  page.on('request', (request) => {
    const name = /\/(vec-[^/?#]+)/.exec(request.url())?.[1];
    if (name) requests.set(name, (requests.get(name) ?? 0) + 1);
  });
  await page.goto(appUrl);
  await expect(page.getByTestId('storage-mode')).toBeVisible();
  remote = await routeRemoteContent(page);
  await page.addScriptTag({ content: await sanitizerBundle() });
});

const IMAGE_VECTORS = {
  'vec-img-src.png': `<img src="${R}/vec-img-src.png">`,
  'vec-img-srcset.png': `<img srcset="${R}/vec-img-srcset.png 1x">`,
  'vec-picture-source.png': `<picture><source srcset="${R}/vec-picture-source.png"><img src="data:image/png;base64,${PIXEL_PNG_BASE64}"></picture>`,
  'vec-background.png': `<table background="${R}/vec-background.png"><tr><td>x</td></tr></table>`,
  'vec-poster.png': `<video poster="${R}/vec-poster.png"></video>`,
  'vec-input-image.png': `<input type="image" src="${R}/vec-input-image.png">`,
  'vec-svg-image.png': `<svg width="4" height="4"><image href="${R}/vec-svg-image.png" width="4" height="4"/></svg>`,
};

const OTHER_BODY = [
  `<p style="background: url(${R}/vec-style-attr.png)">x</p>`,
  '<img src="//remote.exhumail.test/vec-protocol-relative.png">',
  '<img src="vec-relative.png">',
  `<video><source src="${R}/vec-source-element.png"></video>`,
];

// page.route cannot observe preconnect and dns-prefetch; the 'leaves no link' test guards them.
const HEAD =
  `<meta http-equiv="refresh" content="0;url=${R}/vec-refresh">` +
  `<link rel="stylesheet" href="${R}/vec-link.css">` +
  `<link rel="preconnect" href="${R}/vec-preconnect">` +
  `<link rel="dns-prefetch" href="${R}/vec-dns-prefetch">` +
  `<link rel="prefetch" href="${R}/vec-prefetch.png">` +
  `<base href="${R}/base/">` +
  `<style>@import url("${R}/vec-import.css"); .a { background: url(${R}/vec-css-style.png) }</style>`;

const MESSAGE_HTML =
  `<html><head>${HEAD}</head><body><p class="a">sentinel</p>` +
  [...Object.values(IMAGE_VECTORS), ...OTHER_BODY].join('') +
  '</body></html>';

// 7 image vectors, the protocol-relative image, two CSS backgrounds, not the @import; only the vectors load on opt-in.
const HELD_BACK_BEFORE_OPT_IN = 10;
const HELD_BACK_AFTER_OPT_IN = 3;

test('sends no request for any remote vector before the opt-in', async ({
  page,
}) => {
  const { parts } = await render(page, MESSAGE_HTML, {
    allowRemoteImages: false,
  });
  expect([...requests]).toEqual([]);
  expect(parts.heldBackUrls).toBe(HELD_BACK_BEFORE_OPT_IN);
});

test('lets only images load after the opt-in', async ({ page }) => {
  const { parts } = await render(page, MESSAGE_HTML, {
    allowRemoteImages: true,
  });
  const allowed = new Set(Object.keys(IMAGE_VECTORS));
  expect([...requests.keys()].filter((name) => !allowed.has(name))).toEqual([]);
  expect(requests.get('vec-img-src.png')).toBe(1);
  expect(parts.heldBackUrls).toBe(HELD_BACK_AFTER_OPT_IN);
});

test('leaves no link, meta or base element in the output', async ({ page }) => {
  const { parts } = await render(page, MESSAGE_HTML, {
    allowRemoteImages: true,
  });
  for (const element of ['<link', '<meta', '<base']) {
    expect(parts.head + parts.body).not.toContain(element);
  }
});

test('marks a blocked image at its own size without a request', async ({
  page,
}) => {
  const { frame } = await render(
    page,
    `<img id="b" src="${R}/vec-blocked.png" width="40" height="20" alt="Logo">`,
    { allowRemoteImages: false },
  );
  const image = frame.locator('#b');
  await expect(image).toHaveAttribute(BLOCKED_IMAGE_ATTRIBUTE, '');
  await expect(image).toHaveCSS('background-color', 'rgb(246, 248, 250)');
  expect(
    await image.evaluate((element) => {
      const { width, height } = element.getBoundingClientRect();
      return { width, height };
    }),
  ).toEqual({ width: 40, height: 20 });
  expect([...requests]).toEqual([]);
});

const CSS_PAYLOADS: Record<string, string> = {
  control: `<style>p{background:url(${R}/vec-control.png)}</style><p>x</p>`,
  'bad url swallows the next declaration': `<style>p{a: url(data:'); background: url(${R}/vec-badurl.png); b: ')}</style><p>x</p>`,
  'comment opener in a string': `<style>p{content:"/*"} p{background:url(${R}/vec-cmtstr.png)} p{content:"*/"}</style><p>x</p>`,
  'double escaped url': `<style>p{background:url(x)} q{background:u\\5c 72l(${R}/vec-dblesc.png)}</style><q>x</q>`,
  'double escaped url in style attribute': `<p style="background:url(x); background-image: u\\5c 72l(${R}/vec-dblesc-attr.png)">x</p>`,
  'double escaped image-set': `<p style="background:url(x); background-image: image-s\\5c 65t('${R}/vec-imgset.png' 1x)">x</p>`,
  'escape builds a comment': `<style>p{background:url(x)} q{background:url("data:image/png;base64,AA" \\2f\\2a " \\2a\\2f ), url(${R}/vec-mkcomment.png) \\2f\\2a " \\2a\\2f}</style><q>x</q>`,
  'escaped import': `<style>@i\\5c 6dport "${R}/vec-dblimport.css"; p{background:url(x)}</style><p>x</p>`,
  'import hidden by comment strings': `<style>@foo "/*"; @import "${R}/vec-cmtimport.css"; @foo "*/";</style><p>x</p>`,
  'import with url': `<style>@import url(${R}/vec-import-url.css) screen; p{color:red}</style><p>x</p>`,
  'upper case import': `<style>@IMPORT url(${R}/vec-upper-import.css); p{color:red}</style><p>x</p>`,
  'escaped import keyword': `<style>@\\69mport url(${R}/vec-esc-import.css); p{color:red}</style><p>x</p>`,
  'import after a layer statement': `<style>@layer a; @import url(${R}/vec-layer-import.css) layer(a); p{color:red}</style><p>x</p>`,
  'escaped font source': `<style>@font-face{font-family:zz; src: u\\5c 72l(${R}/vec-font.woff)} p{font-family:zz; background:url(y)}</style><p>x</p>`,
  'font source': `<style>@font-face{font-family:zz; src: url(${R}/vec-font2.woff)} p{font-family:zz}</style><p>x</p>`,
  'media rule': `<style>@media screen{p{background:url(${R}/vec-media.png)}}</style><p>x</p>`,
  'supports rule': `<style>@supports (display:block){p{background:url(${R}/vec-supports.png)}}</style><p>x</p>`,
  'layer rule': `<style>@layer a{p{background:url(${R}/vec-layer.png)}}</style><p>x</p>`,
  'container rule': `<style>@container (min-width:1px){p{background:url(${R}/vec-container.png)}}</style><p>x</p>`,
  'nested rule': `<style>p{color:red; & b{background:url(${R}/vec-nested.png)}}</style><p><b>x</b></p>`,
  keyframes: `<style>@keyframes k{from{background:url(${R}/vec-keyframes.png)}to{color:red}} p{animation:k 1s}</style><p>x</p>`,
  'hover rule': `<style>p:hover{background:url(${R}/vec-hover.png)}</style><p>x</p>`,
  'custom property': `<style>p{--bg:url(${R}/vec-custom.png); background:var(--bg)}</style><p>x</p>`,
  'escaped custom property': `<style>p{--bg:u\\72l(${R}/vec-custom-esc.png); background:var(--bg)}</style><p>x</p>`,
  'string in url function': `<style>p{--s:"${R}/vec-varstring.png"; background:url(var(--s))}</style><p>x</p>`,
  'registered url property': `<style>@property --u{syntax:'<url>';inherits:false;initial-value:url(${R}/vec-property.png)} p{background:var(--u)}</style><p>x</p>`,
  'cursor and list style': `<style>p{cursor:url(${R}/vec-cursor.png),auto; list-style-image:url(${R}/vec-list.png); border-image:url(${R}/vec-border.png) 1; mask-image:url(${R}/vec-mask.png); content:url(${R}/vec-content.png)}</style><p>x</p>`,
  'image functions': `<style>p{background:-webkit-image-set(url(${R}/vec-wk-set.png) 1x); b:image("${R}/vec-image.png"); c:cross-fade(url(${R}/vec-fade.png),url(x)); d:src("${R}/vec-src.png")}</style><p>x</p>`,
  'style attribute functions': `<p style="background:image-set('${R}/vec-attr-set.png' 1x); cursor:url(${R}/vec-attr-cursor.png),auto">x</p>`,
  namespace: `<style>@namespace url(${R}/vec-ns); p{color:red}</style><p>x</p>`,
  'function default': `<style>@function --f(--a: url(${R}/vec-fn-url.png)) { result: var(--a); } p{background-image:--f()}</style><p>x</p>`,
  'function image-set default': `<style>@function --f(--a: image-set("${R}/vec-fn-set.png" 1x)) { result: var(--a); } p{background-image:--f()}</style><p>x</p>`,
  'function escaped default': `<style>@function --f(--a: u\\72l(${R}/vec-fn-esc.png)) { result: var(--a); } p{background-image:--f()}</style><p>x</p>`,
  'function in media': `<style>@media (min-width:1px) { @function --f(--a: url(${R}/vec-fn-media.png)) { result: var(--a); } } p{background-image:--f()}</style><p>x</p>`,
  'function in layer': `<style>@layer a { @function --f(--a: url(${R}/vec-fn-layer.png)) { result: var(--a); } } p{background-image:--f()}</style><p>x</p>`,
  'function in list style': `<style>@function --f(--a: url(${R}/vec-fn-list.png)) { result: var(--a); } p{list-style-image:--f()}</style><p>x</p>`,
  'function used from a style attribute': `<style>@function --f(--a: url(${R}/vec-fn-attr.png)) { result: var(--a); }</style><p style="background-image:--f()">x</p>`,
  'var fallback hides a url behind a data comment': `<style>p{background-image:var(--n, /*url("data:*/url(${R}/vec-var-comment.png)/*")*/)}</style><p style="width:50px;height:20px">x</p>`,
  'var fallback hides a url in a style attribute': `<p style="width:50px;height:20px;background-image:var(--n, /*url(&quot;data:*/url(${R}/vec-var-attr.png)/*&quot;)*/)">x</p>`,
  'var fallback hides a url behind data strings': `<style>p::before{content:var(--n, 'url("data:' url(${R}/vec-var-string.png) '")')}</style><p>x</p>`,
  'escaped url in a var fallback': `<style>p{background-image:var(--n, u\\72l(${R}/vec-esc-var.png))}</style><p style="width:50px;height:20px">x</p>`,
  'escaped url in a var fallback in a style attribute': `<p style="width:50px;height:20px;background-image:var(--n, u\\72l(${R}/vec-esc-var-attr.png))">x</p>`,
  'escaped var hides a url behind data strings': `<style>p::before{content:v\\61r(--n, 'url("data:' url(${R}/vec-esc-var-strings.png) '")')}</style><p>x</p>`,
  'escaped url in an if branch': `<style>p{background-image:if(else: u\\72l(${R}/vec-esc-if.png))}</style><p style="width:50px;height:20px">x</p>`,
  'escaped image-set in a var fallback': `<p style="width:50px;height:20px;background-image:var(--n, im\\61ge-set('${R}/vec-esc-set.png' 1x))">x</p>`,
  'escaped url in a shorthand var fallback': `<p style="width:50px;height:20px;background:var(--n, u\\72l(${R}/vec-esc-shorthand.png))">x</p>`,
  'dashed function hides a url behind data strings': `<style>p::before{content:--f('url("data:' url(${R}/vec-dashed.png) '")')}</style><p>x</p>`,
  'hex escape with a space in an if branch': `<p style="width:50px;height:20px;background-image:var(--n, if(else: \\75 rl(${R}/vec-fz-if.png)))">x</p>`,
  'upper case escaped var': `<style>p::before{content:V\\41R(--n, 'url("data:' url(${R}/vec-fz-upper.png) '")')}</style><p>x</p>`,
  'escaped dashed function': `<style>p::before{content:url("data:,a") \\--f(u\\72l(${R}/vec-fz-dashed.png))}</style><p>x</p>`,
  'remote url without slashes': `<style>p{background-image:url(https:remote.exhumail.test/vec-cnt-noslash.png)}</style><p style="width:50px;height:20px">x</p>`,
  'backslashes as slashes': `<p style="width:50px;height:20px;background-image:url('\\\\\\\\remote.exhumail.test/vec-cnt-bs.png')">x</p>`,
  'slash and backslash': `<style>p{background-image:url("/\\\\remote.exhumail.test/vec-cnt-sbs.png")}</style><p style="width:50px;height:20px">x</p>`,
  'escaped scheme': `<p style="width:50px;height:20px;background-image:var(--n, url(https\\:\\/\\/remote.exhumail.test/vec-cnt-esc.png))">x</p>`,
  'markup in a string': `<style>p{background:url(x)} q{content:"\\3c /style\\3e \\3c img src=${R}/vec-styleout.png\\3e "}</style><p>x</p>`,
  'markup in an svg style': `<svg><style>p{background:url(x)} q{content:"\\3c /style\\3e \\3c img src=${R}/vec-svgstyleout.png\\3e "}</style></svg><p>x</p>`,
  'body background closes its string': `<body background="data:image/png,&quot;), url(&quot;${R}/vec-body-quote.png"><p>x</p></body>`,
  'body background breaks out of its url': `<body background="data:image/png,&#12;);background-image:url(${R}/vec-body-background.png);--x:("><p>x</p></body>`,
  'body style attribute': `<body style="font-family: 'a&b'; background-image: image-set('${R}/vec-body-style.png' 1x)"><p>x</p></body>`,
};

for (const [name, html] of Object.entries(CSS_PAYLOADS)) {
  for (const allowRemoteImages of [false, true]) {
    test(`sends no CSS request for: ${name} (images ${allowRemoteImages ? 'allowed' : 'blocked'})`, async ({
      page,
    }) => {
      await render(page, html, { allowRemoteImages });
      expect([...requests]).toEqual([]);
    });
  }
}

test('counts a remote CSS URL as held back in both modes', async ({ page }) => {
  const html = CSS_PAYLOADS['control'] ?? '';
  expect(
    (await render(page, html, { allowRemoteImages: false })).parts.heldBackUrls,
  ).toBe(1);
  expect(
    (await render(page, html, { allowRemoteImages: true })).parts.heldBackUrls,
  ).toBe(1);
});

test('parses a sheet with @import without a console message', async ({
  page,
}) => {
  const html = `<style>@import url("${R}/vec-quiet-import.css"); p{color:red}</style><p>x</p>`;
  const options = { allowRemoteImages: false };
  const messages: string[] = [];
  const collect = (message: ConsoleMessage) =>
    messages.push(`${message.type()}: ${message.text()}`);
  // Chromium logs Playwright's own scripts in the sandboxed frame as blocked, so only the sanitizer run is heard.
  page.on('console', collect);
  await sanitizeInPage(page, html, options);
  page.off('console', collect);
  expect(messages).toEqual([]);
  const { parts } = await render(page, html, options);
  expect(parts.head).toContain('color: red');
  expect(parts.head).not.toContain('exhumail-import-guard');
  expect([...requests]).toEqual([]);
});

test('keeps CSS that holds no URL when a sheet has one', async ({ page }) => {
  const { frame } = await render(
    page,
    '<style>.a\\:b{color:rgb(255, 0, 0)} p{background:url(x)} @media screen{.c{color:rgb(0, 0, 255)}}</style><p id="p" class="a:b c" style="margin-top: 7px; background: url(y)">x</p>',
    { allowRemoteImages: true },
  );
  await expect(frame.locator('#p')).toHaveCSS('margin-top', '7px');
  await expect(frame.locator('#p')).toHaveCSS('color', 'rgb(0, 0, 255)');
});

test('keeps data images in CSS', async ({ page }) => {
  const { frame } = await render(
    page,
    `<style>p{background:url(data:image/png;base64,${PIXEL_PNG_BASE64})}</style><p id="p" style="background-image:url(data:image/png;base64,${PIXEL_PNG_BASE64})">x</p>`,
    { allowRemoteImages: false },
  );
  await expect(frame.locator('#p')).toHaveCSS(
    'background-image',
    /^url\("data:image\/png/,
  );
});

test('keeps an inline SVG data image in CSS without counting it', async ({
  page,
}) => {
  const svg = `data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' width='4' height='4'%3e%3c/svg%3e`;
  const { parts, frame } = await render(
    page,
    `<style>.s{background-image:url("${svg}")}</style><p id="s" class="s">x</p><p id="a" style="background-image:url(&quot;${svg}&quot;)">y</p>`,
    { allowRemoteImages: false },
  );
  for (const id of ['#s', '#a']) {
    await expect(frame.locator(id)).toHaveCSS(
      'background-image',
      /^url\("data:image\/svg\+xml/,
    );
  }
  expect(parts.heldBackUrls).toBe(0);
});

test('renders a body that holds only text and a comment', async ({ page }) => {
  const { frame } = await render(
    page,
    '<html><body><!-- x -->Reply to &lt;john@example.com&gt;</body></html>',
    { allowRemoteImages: false },
  );
  await expect(frame.locator('body')).toHaveText('Reply to <john@example.com>');
});

for (const allowRemoteImages of [false, true]) {
  test(`leaves no template contents in the output (images ${allowRemoteImages ? 'allowed' : 'blocked'})`, async ({
    page,
  }) => {
    const { parts } = await render(
      page,
      `<template><img srcset="${R}/vec-template.png 1x"><p>t</p></template><p>x</p>`,
      { allowRemoteImages },
    );
    expect([...requests]).toEqual([]);
    expect(parts.body).not.toContain('template');
    expect(parts.body).not.toContain('exhumail.test');
  });
}

test('keeps a style sheet wrapped in HTML comment markers', async ({
  page,
}) => {
  const { parts, frame } = await render(
    page,
    '<html><head><style type="text/css"><!--\n  p { color: rgb(255, 0, 0) }\n  .c { color: rgb(0, 0, 255) }\n--></style></head><body><p id="p">x</p><p id="c" class="c">y</p></body></html>',
    { allowRemoteImages: false },
  );
  expect(parts.head).toContain('<style');
  await expect(frame.locator('#p')).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(frame.locator('#c')).toHaveCSS('color', 'rgb(0, 0, 255)');
});

test('drops SVG presentation URLs that leave the document', async ({
  page,
}) => {
  const attributes = [
    'fill',
    'stroke',
    'mask',
    'clip-path',
    'filter',
    'marker-end',
  ];
  const html =
    '<svg width="30" height="30">' +
    attributes
      .map(
        (name) =>
          `<rect width="9" height="9" ${name}="url(${R}/vec-svg-${name}.svg#x)"/>`,
      )
      .join('') +
    `<rect width="9" height="9" mask="image-set('${R}/vec-svg-set.png' 1x)"/>` +
    `<rect width="9" height="9" mask="-webkit-image-set('${R}/vec-svg-wk-set.png' 1x)"/>` +
    '<rect id="local" width="9" height="9" fill="url(#g)"/></svg>';
  const { parts } = await render(page, html, { allowRemoteImages: true });
  expect([...requests]).toEqual([]);
  expect(parts.body).toContain('fill="url(#g)"');
  expect(parts.body).not.toContain('exhumail.test');
});

test('opens an SVG link without navigating the frame', async ({ page }) => {
  const { parts, frame } = await render(
    page,
    `<svg width="200" height="60"><a id="l" xlink:href="${R}/vec-svg-link"><rect width="200" height="60"/></a></svg>`,
    { allowRemoteImages: false },
  );
  expect(parts.body).toContain('target="_blank"');
  const popup = page.waitForEvent('popup');
  await frame.locator('rect').click();
  await (await popup).close();
  await expect(frame.locator('#l')).toBeAttached();
});

const LINK_HREFS: [href: string, expected: string | null][] = [
  ['HTTPS://Example.COM/a', 'https://example.com/a'],
  ['https:example.com/b', 'https://example.com/b'],
  ['https:\\\\example.com\\c', 'https://example.com/c'],
  ['ht&#9;tps://example.com/d', 'https://example.com/d'],
  ['mailto:alice@example.com', 'mailto:alice@example.com'],
  ['tel:+4930123456', 'tel:+4930123456'],
  ['other.html', null],
  ['//example.com/e', null],
  ['\\\\example.com\\f', null],
  ['javascript:alert(1)', null],
];

test('keeps only absolute web, mail and phone links', async ({ page }) => {
  const { frame } = await render(
    page,
    LINK_HREFS.map(
      ([href], index) => `<a id="l${index}" href="${href}">l${index}</a>`,
    ).join(''),
    { allowRemoteImages: false },
  );
  for (const [index, [, expected]] of LINK_HREFS.entries()) {
    const link = frame.locator(`#l${index}`);
    if (expected === null) await expect(link).not.toHaveAttribute('href');
    else await expect(link).toHaveAttribute('href', expected);
    // The engine's own resolution is where a click goes; clicking would reach a real host.
    expect(
      await link.evaluate((anchor: HTMLAnchorElement) => anchor.href),
    ).toBe(expected ?? '');
  }
});

test('drops MathML hrefs, which some engines follow as links', async ({
  page,
}) => {
  const { frame } = await render(
    page,
    '<math><mi id="m" href="https://example.com/">x</mi><mi id="r" href="other.html">y</mi></math>',
    { allowRemoteImages: false },
  );
  for (const id of ['#m', '#r']) {
    const element = frame.locator(id);
    await expect(element).not.toHaveAttribute('href');
    expect(
      await element.evaluate((node) => node.matches(':any-link')),
      id,
    ).toBe(false);
  }
});

test('does not mark text inside SVG', async ({ page }) => {
  const { frame } = await render(
    page,
    '<svg width="120" height="30"><text id="t" x="0" y="20">rechnung</text></svg>',
    { allowRemoteImages: false, highlightTerms: ['rechnung'] },
  );
  await expect(frame.locator('#t')).toHaveText('rechnung');
  await expect(frame.locator('mark')).toHaveCount(0);
});

test('counts each held-back remote URL once', async ({ page }) => {
  const html =
    `<img src="${R}/vec-count-a.png"><img srcset="${R}/vec-count-a.png 1x">` +
    `<style>.b{background:url(${R}/vec-count-b.png)} ` +
    `@keyframes k{from{background:url(${R}/vec-count-c.png)}to{background:url(${R}/vec-count-c.png)}} ` +
    `@font-face{font-family:f;src:url(${R}/vec-count-f.woff)}</style>` +
    `<svg width="9" height="9"><rect width="9" height="9" fill="url(${R}/vec-count-e.svg#p)"/>` +
    `<rect width="9" height="9" mask="image-set('${R}/vec-count-g.png' 1x)"/></svg>`;
  const blocked = await render(page, html, { allowRemoteImages: false });
  expect(blocked.parts.heldBackUrls).toBe(6);
  const allowed = await render(page, html, { allowRemoteImages: true });
  expect(allowed.parts.heldBackUrls).toBe(5);
});

const SVG_COMMENT_PAYLOADS: Record<string, string> = {
  mask: `<rect width="9" height="9" mask="/*url(#*/url(${R}/vec-svg-c-mask.png)"/>`,
  'mask with image-set': `<rect width="9" height="9" mask="/*url(#*/image-set(url(${R}/vec-svg-c-set.png) 1x)"/>`,
  'mask with a spaced comment': `<rect width="9" height="9" mask="/* url( '#a */ url(${R}/vec-svg-c-spaced.png)"/>`,
  fill: `<rect width="9" height="9" fill="/*url(#*/url(${R}/vec-svg-c-fill.svg#p)"/>`,
};

for (const [name, rect] of Object.entries(SVG_COMMENT_PAYLOADS)) {
  test(`drops and counts an SVG ${name} that hides a url in a comment`, async ({
    page,
  }) => {
    const { parts } = await render(
      page,
      `<svg width="20" height="20">${rect}</svg>`,
      { allowRemoteImages: true },
    );
    expect([...requests]).toEqual([]);
    expect(parts.body).not.toContain('exhumail.test');
    expect(parts.heldBackUrls).toBe(1);
  });
}

// One remote URL each; listed engines drop the declaration in their own parser, so the walk sees nothing to count.
const COUNTED_CSS_PAYLOADS: Record<string, string[]> = {
  'var fallback hides a url behind a data comment': [],
  'var fallback hides a url in a style attribute': [],
  'var fallback hides a url behind data strings': [],
  'escaped url in a var fallback': [],
  'escaped url in a var fallback in a style attribute': [],
  'escaped var hides a url behind data strings': [],
  'escaped url in an if branch': ['firefox'],
  'escaped image-set in a var fallback': [],
  'escaped url in a shorthand var fallback': [],
  'dashed function hides a url behind data strings': ['firefox'],
  'hex escape with a space in an if branch': [],
  'upper case escaped var': [],
  'escaped dashed function': ['firefox'],
  'remote url without slashes': [],
  'backslashes as slashes': [],
  'slash and backslash': [],
  'escaped scheme': [],
};

for (const [name, unseenBy] of Object.entries(COUNTED_CSS_PAYLOADS)) {
  test(`drops and counts the URL of: ${name}`, async ({
    page,
    browserName,
  }) => {
    const { parts } = await render(page, CSS_PAYLOADS[name] ?? '', {
      allowRemoteImages: true,
    });
    expect([...requests]).toEqual([]);
    expect(parts.head + parts.body).not.toContain('exhumail.test');
    expect(parts.heldBackUrls).toBe(unseenBy.includes(browserName) ? 0 : 1);
  });
}

const PIXEL_DATA_URL = `data:image/png;base64,${PIXEL_PNG_BASE64}`;
// A parenthesis in a descriptor makes the browser read a comma inside a URL as a separator.
const SRCSET_PAYLOADS: Record<string, string> = {
  'parenthesis in a density descriptor': `<img srcset="${PIXEL_DATA_URL} (, data:image/png;x),${R}/vec-srcset-paren.png">`,
  'parenthesis in a width descriptor': `<img sizes="10px" srcset="${PIXEL_DATA_URL} 1w (, data:image/png;x),${R}/vec-srcset-paren-w.png 2w">`,
  'parenthesis in a picture source': `<picture><source srcset="${PIXEL_DATA_URL} (, data:image/png;x),${R}/vec-srcset-paren-source.png"><img src="${PIXEL_DATA_URL}"></picture>`,
};

for (const [name, html] of Object.entries(SRCSET_PAYLOADS)) {
  for (const allowRemoteImages of [false, true]) {
    test(`drops and counts a srcset with a ${name} (images ${allowRemoteImages ? 'allowed' : 'blocked'})`, async ({
      page,
    }) => {
      const { parts } = await render(page, html, { allowRemoteImages });
      expect([...requests]).toEqual([]);
      expect(parts.body).not.toContain('exhumail.test');
      expect(parts.heldBackUrls).toBe(1);
    });
  }
}

// A CSS escape reads as `<` once the engine re-serialises the sheet, so the style element must not break out.
const BREAKOUT = `\\3c /style>\\3c img src=${R}/vec-breakout.png>`;
const BREAKOUT_STYLES = [
  [
    'an HTML style in the head',
    'head',
    `<style>p::after { content: "${BREAKOUT}" }</style>`,
  ],
  [
    'an HTML style in the body',
    'body',
    `<style>p::after { content: "${BREAKOUT}" }</style>`,
  ],
  [
    'an SVG style',
    'body',
    `<svg><style>text { font-family: "${BREAKOUT}" }</style><text>x</text></svg>`,
  ],
  ['a custom property', 'head', `<style>p { --x: "${BREAKOUT}" }</style>`],
  [
    'an attribute selector',
    'head',
    `<style>p[title="${BREAKOUT}"] { color: red }</style>`,
  ],
] as const;

for (const allowRemoteImages of [false, true]) {
  for (const [name, place, style] of BREAKOUT_STYLES) {
    test(`keeps a CSS-escaped style breakout in ${name} inert (images ${allowRemoteImages ? 'allowed' : 'blocked'})`, async ({
      page,
    }) => {
      const html =
        place === 'head'
          ? `<html><head>${style}</head><body><p>x</p></body></html>`
          : `<html><body><p>x</p>${style}</body></html>`;
      const { parts, frame } = await render(page, html, { allowRemoteImages });
      expect(parts.head + parts.body).not.toContain('<img');
      await expect(frame.locator('img')).toHaveCount(0);
      expect([...requests]).toEqual([]);
    });
  }
}
