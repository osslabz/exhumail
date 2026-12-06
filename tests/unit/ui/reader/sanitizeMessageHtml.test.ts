// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { BLOCKED_IMAGE_ATTRIBUTE } from '../../../../src/ui/reader/messageDocument';
import {
  hideBaseElements,
  sanitizeMessageHtml,
  type SanitizeOptions,
} from '../../../../src/ui/reader/sanitizeMessageHtml';

const REMOTE = 'https://remote.exhumail.test';
const PIXEL_URI = 'data:image/png;base64,AQID';
const DATA_IMAGE = 'data:image/png;base64,AAAA';

function sanitize(html: string, options: Partial<SanitizeOptions> = {}) {
  return sanitizeMessageHtml(html, {
    allowRemoteImages: false,
    cidImages: new Map([['pixel@example.com', PIXEL_URI]]),
    highlightTerms: [],
    ...options,
  });
}

function bodyOf(html: string, options: Partial<SanitizeOptions> = {}): Element {
  const holder = document.createElement('div');
  holder.innerHTML = sanitize(html, options).body;
  return holder;
}

const REMOTE_VECTORS =
  `<img id="src" src="${REMOTE}/img.png">` +
  `<img id="srcset" srcset="${REMOTE}/set.png 1x">` +
  `<table id="bg" background="${REMOTE}/bg.png"><tr><td>x</td></tr></table>` +
  `<video id="poster" poster="${REMOTE}/poster.png"></video>` +
  `<svg id="svg" width="10" height="10"><image href="${REMOTE}/svg.png" width="10" height="10"/></svg>`;

const NON_REMOTE_VECTORS =
  '<img id="protocol" src="//remote.exhumail.test/f.png">' +
  '<img id="relative" src="f.png">' +
  '<img id="file" src="file:///f.png">';

describe('sanitizeMessageHtml', () => {
  it('drops style elements and attributes when the browser cannot parse CSS', () => {
    vi.stubGlobal(
      'CSSStyleSheet',
      class {
        constructor() {
          throw new Error('no CSS parser');
        }
      },
    );
    vi.spyOn(
      window.document.implementation,
      'createHTMLDocument',
    ).mockImplementation(() => {
      throw new Error('no inert document');
    });
    const result = sanitize(
      '<html><head><style>p{}</style></head><body><style>q{}</style><p style="color: red">x</p></body></html>',
    );
    expect(result.head).toBe('');
    expect(result.body).not.toContain('<style');
    expect(result.body).toContain('<p>x</p>');
  });

  it('drops active and navigating elements', () => {
    const { head, body } = sanitize(
      '<html><head><meta http-equiv="refresh" content="0;url=https://remote.exhumail.test/"><base href="https://remote.exhumail.test/">' +
        '<link rel="stylesheet" href="https://remote.exhumail.test/a.css"></head><body>' +
        '<script>alert(1)</script><img src="data:image/png;base64,AAAA" onerror="alert(1)">' +
        '<iframe src="https://remote.exhumail.test/"></iframe><object data="x"></object><embed src="x">' +
        '<p onclick="alert(1)">text</p></body></html>',
    );
    const out = head + body;
    for (const forbidden of [
      '<script',
      'onerror',
      'onclick',
      '<iframe',
      '<object',
      '<embed',
      '<meta',
      '<base',
      '<link',
      'remote.exhumail.test',
    ]) {
      expect(out).not.toContain(forbidden);
    }
    expect(out).toContain('text');
  });

  it('drops prefetch controls and resource hints in head and body', () => {
    const hints =
      '<meta http-equiv="x-dns-prefetch-control" content="on">' +
      '<link rel="dns-prefetch" href="https://remote.exhumail.test/">' +
      '<link rel="preconnect" href="https://remote.exhumail.test/">' +
      '<link rel="prefetch" href="https://remote.exhumail.test/p.png">' +
      '<link rel="prerender" href="https://remote.exhumail.test/page">';
    const { head, body } = sanitize(
      `<html><head>${hints}</head><body><p>text</p>${hints}</body></html>`,
    );
    expect(head).toBe('');
    expect(body).toBe('<p>text</p>');
  });

  it('opens every link in a new browsing context', () => {
    const body = bodyOf(
      '<a id="a" href="https://remote.exhumail.test/x" target="_self" rel="opener">a</a>' +
        '<map name="m"><area id="area" href="https://remote.exhumail.test/y"></map>' +
        '<a id="js" href="javascript:alert(1)">js</a>',
    );
    for (const id of ['a', 'area']) {
      const element = body.querySelector(`#${id}`);
      expect(element?.getAttribute('target')).toBe('_blank');
      expect(element?.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(body.querySelector('#js')?.hasAttribute('href')).toBe(false);
  });

  it('drops link hrefs that are not absolute web, mail or phone URLs', () => {
    const body = bodyOf(
      '<a id="relative" href="other.html">Other</a><a id="path" href="/exhumail/">App</a>' +
        '<a id="query" href="?archive=mail">Query</a><a id="fragment" href="#top">Top</a>' +
        '<a id="protocol" href="//example.com/a">Host</a><a id="ftp" href="ftp://example.com/">Files</a>' +
        '<map name="m"><area id="area" href="other.html"></map>' +
        '<svg width="9" height="9"><a id="svg" xlink:href="other.html"><rect width="9" height="9"/></a></svg>',
    );
    for (const id of [
      'relative',
      'path',
      'query',
      'fragment',
      'protocol',
      'ftp',
      'area',
    ]) {
      const link = body.querySelector(`#${id}`);
      expect(link?.hasAttribute('href'), id).toBe(false);
      expect(link?.hasAttribute('target'), id).toBe(false);
      expect(link?.hasAttribute('rel'), id).toBe(false);
    }
    expect(body.querySelector('#svg')?.hasAttribute('xlink:href')).toBe(false);
    expect(body.querySelector('#relative')?.textContent).toBe('Other');
  });

  it('writes a kept link href in its parsed form', () => {
    const body = bodyOf(
      '<a id="a" href="https:example.com/a">a</a>' +
        '<map name="m"><area id="area" href="HTTPS://Example.COM/b"></map>' +
        '<svg width="9" height="9"><a id="svg" xlink:href="https:\\\\example.com\\c"><rect width="9" height="9"/></a></svg>',
    );
    expect(body.querySelector('#a')?.getAttribute('href')).toBe(
      'https://example.com/a',
    );
    expect(body.querySelector('#area')?.getAttribute('href')).toBe(
      'https://example.com/b',
    );
    expect(body.querySelector('#svg')?.getAttribute('xlink:href')).toBe(
      'https://example.com/c',
    );
  });

  it.each([
    [
      'a relative MathML href',
      '<math><mi id="x" href="other.html">x</mi></math>',
    ],
    [
      'an absolute MathML href',
      '<math><mi id="x" href="https://example.com/">x</mi></math>',
    ],
    [
      'a MathML xlink:href',
      '<math><mi id="x" xlink:href="other.html">x</mi></math>',
    ],
    ['an href on an HTML element', '<div id="x" href="other.html">x</div>'],
    [
      'an href on an SVG shape',
      '<svg width="9" height="9"><rect id="x" width="9" height="9" href="other.html"/></svg>',
    ],
    [
      'a fragment href on an SVG element',
      '<svg><linearGradient id="x" href="#g"></linearGradient></svg>',
    ],
    [
      'an xlink:href on an HTML element',
      '<div id="x" xlink:href="other.html">x</div>',
    ],
  ])('drops %s, which is no link', (_name, html) => {
    const element = bodyOf(html).querySelector('#x');
    expect(element).not.toBeNull();
    expect(element?.hasAttribute('href')).toBe(false);
    expect(element?.hasAttribute('xlink:href')).toBe(false);
    expect(element?.hasAttribute('target')).toBe(false);
    expect(element?.hasAttribute('rel')).toBe(false);
  });

  it('opens SVG links in a new browsing context too', () => {
    const body = bodyOf(
      `<svg width="20" height="20"><a id="x" xlink:href="${REMOTE}/phish"><rect width="20" height="20"/></a>` +
        `<a id="h" href="${REMOTE}/phish"><rect width="20" height="20"/></a>` +
        '<a id="js" xlink:href="javascript:alert(1)"><rect width="20" height="20"/></a></svg>',
    );
    for (const id of ['x', 'h']) {
      const link = body.querySelector(`#${id}`);
      expect(link?.getAttribute('target')).toBe('_blank');
      expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(body.querySelector('#js')?.hasAttribute('xlink:href')).toBe(false);
  });

  it.each([
    "image-set('https://remote.exhumail.test/x.png' 1x)",
    "-webkit-image-set('https://remote.exhumail.test/x.png' 1x)",
    "cross-fade(url(#a), 'x.png')",
    "src('https://remote.exhumail.test/x.png')",
  ])('drops the SVG mask value %s', (value) => {
    const body = bodyOf(
      `<svg width="20" height="20"><rect id="r" width="20" height="20" mask="${value}"/></svg>`,
    );
    expect(body.querySelector('#r')?.hasAttribute('mask')).toBe(false);
  });

  it.each([
    '/*url(#*/url(https://remote.exhumail.test/x.png)',
    "/* url( '#a */ url(https://remote.exhumail.test/x.png)",
    '/*url(#*/image-set(url(https://remote.exhumail.test/x.png) 1x)',
    'url(#a) url(https://remote.exhumail.test/x.png)',
    'url(#a)/**/url(https://remote.exhumail.test/x.png)',
    'url(#a), url(https://remote.exhumail.test/x.png)',
  ])('drops and counts the SVG fill value %s', (value) => {
    const result = sanitize(
      `<svg width="20" height="20"><rect id="r" width="20" height="20" fill="${value.replaceAll('"', '&quot;')}"/></svg>`,
    );
    expect(result.body).not.toContain('exhumail.test');
    expect(result.heldBackUrls).toBe(1);
  });

  it.each([
    'url(#a)',
    ' url( #a ) ',
    'url("#a")',
    "url('#a')",
    'url(#a) none',
    'url(#a) currentColor',
    'url(#a) red',
    'url(#a) #f0c',
  ])('keeps the SVG fill value %s that is a fragment', (value) => {
    const body = bodyOf(
      `<svg width="20" height="20"><rect id="r" width="20" height="20" fill="${value.replaceAll('"', '&quot;')}"/></svg>`,
    );
    expect(body.querySelector('#r')?.hasAttribute('fill')).toBe(true);
  });

  it('counts remote URLs dropped from SVG attributes once each', () => {
    const result = sanitize(
      `<svg width="20" height="20"><rect width="20" height="20" fill="url(${REMOTE}/x.svg#p)" stroke="url(${REMOTE}/x.svg#p)"/>` +
        `<rect width="20" height="20" mask="image-set('${REMOTE}/y.png' 1x)"/></svg>`,
    );
    expect(result.heldBackUrls).toBe(2);
  });

  it.each([
    String.raw`url(https:remote.exhumail.test/x.svg#p)`,
    String.raw`url(\\\\remote.exhumail.test/x.svg#p)`,
    String.raw`url(/\\remote.exhumail.test/x.svg#p)`,
    String.raw`url(https\:\/\/remote.exhumail.test/x.svg#p)`,
    String.raw`u\72l(other.svg#p)`,
  ])(
    'counts a dropped SVG fill value without a readable remote URL: %s',
    (value) => {
      const result = sanitize(
        `<svg width="20" height="20"><rect width="20" height="20" fill="${value}"/></svg>`,
      );
      expect(result.body).not.toContain('fill=');
      expect(result.heldBackUrls).toBe(1);
    },
  );

  it.each(['fill', 'stroke', 'mask', 'clip-path', 'filter', 'marker-end'])(
    'drops a remote url() in the SVG %s attribute and keeps a fragment',
    (name) => {
      const body = bodyOf(
        `<svg width="20" height="20"><rect id="remote" width="20" height="20" ${name}="url(${REMOTE}/x.svg#m)"/>` +
          `<rect id="escaped" width="20" height="20" ${name}="u&#92;72l(${REMOTE}/x.svg#m)"/>` +
          `<rect id="local" width="20" height="20" ${name}="url(#m)"/></svg>`,
      );
      expect(body.querySelector('#remote')?.hasAttribute(name)).toBe(false);
      expect(body.querySelector('#escaped')?.hasAttribute(name)).toBe(false);
      expect(body.querySelector('#local')?.getAttribute(name)).toBe('url(#m)');
    },
  );

  it('resolves cid images to data URIs', () => {
    const body = bodyOf(
      '<img id="known" src="cid:pixel@example.com"><img id="unknown" src="cid:other@example.com">',
    );
    expect(body.querySelector('#known')?.getAttribute('src')).toBe(PIXEL_URI);
    expect(body.querySelector('#unknown')?.hasAttribute('src')).toBe(false);
    expect(
      body.querySelector('#unknown')?.hasAttribute(BLOCKED_IMAGE_ATTRIBUTE),
    ).toBe(true);
  });

  it('resolves cid images in other image attributes', () => {
    const body = bodyOf(
      '<table id="bg" background="CID:pixel%40example.com"><tr><td>x</td></tr></table>',
    );
    expect(body.querySelector('#bg')?.getAttribute('background')).toBe(
      PIXEL_URI,
    );
  });

  it('keeps data images in every image attribute', () => {
    const body = bodyOf(
      `<img id="img" src="${DATA_IMAGE}"><table id="bg" background="${DATA_IMAGE}"><tr><td>x</td></tr></table>`,
    );
    expect(body.querySelector('#img')?.getAttribute('src')).toBe(DATA_IMAGE);
    expect(body.querySelector('#bg')?.getAttribute('background')).toBe(
      DATA_IMAGE,
    );
  });

  it('drops data URLs that are not images', () => {
    const body = bodyOf('<img id="html" src="data:text/html,<b>x</b>">');
    expect(body.querySelector('#html')?.hasAttribute('src')).toBe(false);
    expect(
      body.querySelector('#html')?.hasAttribute(BLOCKED_IMAGE_ATTRIBUTE),
    ).toBe(true);
  });

  it('drops remote and relative image URLs by default', () => {
    const result = sanitize(REMOTE_VECTORS + NON_REMOTE_VECTORS);
    expect(result.body).not.toContain('exhumail.test');
    expect(result.body).not.toContain('f.png');
    expect(result.heldBackUrls).toBe(6);
  });

  it('keeps remote image URLs after the opt-in', () => {
    const result = sanitize(REMOTE_VECTORS + NON_REMOTE_VECTORS, {
      allowRemoteImages: true,
    });
    for (const file of ['img', 'set', 'bg', 'poster', 'svg']) {
      expect(result.body).toContain(`${REMOTE}/${file}.png`);
    }
    expect(result.body).not.toContain('//remote.exhumail.test/f.png"');
    expect(result.body).not.toContain('file:');
    expect(result.body).not.toContain('"f.png"');
    expect(result.heldBackUrls).toBe(1);
  });

  it.each([
    '<img src="//remote.exhumail.test/a.png">',
    '<img srcset="//remote.exhumail.test/a.png 1x">',
    '<img srcset="\\\\remote.exhumail.test/a.png 1x">',
    '<img src="/\\remote.exhumail.test/a.png">',
    '<table background="//remote.exhumail.test/a.png"><tr><td>x</td></tr></table>',
  ])('drops and counts the protocol-relative image URL in %s', (html) => {
    for (const allowRemoteImages of [false, true]) {
      const result = sanitize(html, { allowRemoteImages });
      expect(result.body).not.toContain('exhumail.test');
      expect(result.heldBackUrls).toBe(1);
    }
  });

  it('keeps the text of a body that holds only text and a comment', () => {
    const result = sanitize(
      '<html><body><!-- x -->Reply to &lt;john@example.com&gt;</body></html>',
    );
    expect(result.body).toBe('Reply to &lt;john@example.com&gt;');
  });

  it('keeps the text of an element that holds only text and a comment', () => {
    expect(sanitize('<p id="p">&lt;a&gt;<!--c--></p>').body).toBe(
      '<p id="p">&lt;a&gt;</p>',
    );
  });

  it('counts held-back remote URLs of a srcset one by one and keeps the rest', () => {
    const html = `<img srcset="${DATA_IMAGE} 1x, ${REMOTE}/a.png 2x, ${REMOTE}/b.png 3x">`;
    const blocked = sanitize(html);
    expect(blocked.heldBackUrls).toBe(2);
    expect(blocked.body).toContain(`srcset="${DATA_IMAGE} 1x"`);
    expect(blocked.body).not.toContain('exhumail.test');
  });

  it.each([
    `${DATA_IMAGE} (, data:image/png;x),${REMOTE}/a.png`,
    `${DATA_IMAGE} 1w (, data:image/png;x),${REMOTE}/a.png 2w`,
    `${DATA_IMAGE}\u00a0${REMOTE}/a.png 1x`,
  ])(
    'drops and counts a srcset whose descriptors a browser reads differently: %s',
    (srcset) => {
      for (const allowRemoteImages of [false, true]) {
        const result = sanitize(`<img srcset="${srcset}">`, {
          allowRemoteImages,
        });
        expect(result.body).toBe(`<img ${BLOCKED_IMAGE_ATTRIBUTE}="">`);
        expect(result.heldBackUrls).toBe(1);
      }
    },
  );

  it('keeps a srcset with width, density and height descriptors', () => {
    const srcset = `${DATA_IMAGE} 1.5x, ${DATA_IMAGE} 100w 50h, ${DATA_IMAGE}`;
    expect(sanitize(`<img srcset="${srcset}">`).body).toBe(
      `<img srcset="${srcset}">`,
    );
  });

  it('treats scheme spellings the URL parser accepts as remote', () => {
    const result = sanitize(
      `<img src="HTTPS://remote.exhumail.test/a.png"><img src="ht&#9;tps://remote.exhumail.test/b.png"><img src="https:remote.exhumail.test/c.png">`,
    );
    expect(result.body).not.toContain('exhumail.test');
    expect(result.heldBackUrls).toBe(3);
  });

  it('drops an input image source and counts it', () => {
    const result = sanitize(`<input type="image" src="${REMOTE}/in.png">`);
    expect(result.body).not.toContain('exhumail.test');
    expect(result.heldBackUrls).toBe(1);
  });

  it('removes absolute and protocol-relative URLs from other attributes', () => {
    const body = bodyOf(
      `<form id="form" action="${REMOTE}/post"><button id="btn" formaction="//remote.exhumail.test/p">x</button></form>` +
        `<p id="plain" title="see ${REMOTE}/x">t</p>`,
    );
    expect(body.querySelector('#form')?.hasAttribute('action')).toBe(false);
    expect(body.querySelector('#btn')?.hasAttribute('formaction')).toBe(false);
    expect(body.querySelector('#plain')?.getAttribute('title')).toBe(
      `see ${REMOTE}/x`,
    );
  });

  it('marks query terms in text, not in markup', () => {
    const { head, body } = sanitize(
      '<style>.rechnung{}</style><p title="Rechnung">Stromrechnung <b>Rechnung</b></p>',
      { highlightTerms: ['rechnung'] },
    );
    expect(body.match(/<mark>/g)).toHaveLength(2);
    expect(body).toContain('title="Rechnung"');
    expect(body).toContain('Strom<mark>rechnung</mark>');
    expect(head + body).toContain('.rechnung');
    expect(head).not.toContain('<mark>');
  });

  it('does not mark text inside SVG', () => {
    const { body } = sanitize(
      '<svg><text x="0" y="20">rechnung</text></svg><p>rechnung</p>',
      { highlightTerms: ['rechnung'] },
    );
    expect(body.match(/<mark>/g)).toHaveLength(1);
    expect(body).toContain('<text x="0" y="20">rechnung</text>');
  });

  it('marks nothing for a whitespace-only term', () => {
    const { body } = sanitize('<p> a b</p>', { highlightTerms: [' ', '  '] });
    expect(body).toBe('<p> a b</p>');
  });

  it('marks every match in a large text node', () => {
    const text = 'Lorem ipsum dolor sit amet, Rechnung 2020. '.repeat(42_000);
    const { body } = sanitize(`<pre>${text}</pre>`, {
      highlightTerms: ['rechnung'],
    });
    expect(body.match(/<mark>/g)).toHaveLength(42_000);
  });

  it('escapes text around a mark', () => {
    const { body } = sanitize('<p>a &lt;b&gt; rechnung &amp; c</p>', {
      highlightTerms: ['rechnung'],
    });
    expect(body).toBe('<p>a &lt;b&gt; <mark>rechnung</mark> &amp; c</p>');
  });

  it('returns empty parts for empty input', () => {
    expect(sanitize('')).toEqual({
      head: '',
      body: '',
      bodyStyle: '',
      direction: '',
      heldBackUrls: 0,
      loadableImages: 0,
    });
  });

  it('returns a fresh result for empty input', () => {
    const first = sanitize('');
    first.heldBackUrls = 3;
    expect(sanitize('').heldBackUrls).toBe(0);
  });

  it.each([
    ['an HTML style', 'p::after { content: "BREAKOUT" }'],
    ['a custom property', 'p { --x: "BREAKOUT" }'],
    ['an attribute selector', 'p[title="BREAKOUT"] { color: red }'],
  ])('keeps a CSS-escaped style breakout in %s inert', (_name, css) => {
    const breakout = `\\3c /style>\\3c img src=${REMOTE}/breakout.png>`;
    const result = sanitize(
      `<html><head><style>${css.replace('BREAKOUT', breakout)}</style></head><body><p>x</p></body></html>`,
      { allowRemoteImages: true },
    );
    expect(result.head + result.body).not.toContain('<img');
  });

  describe('blocked images', () => {
    const isMarked = (image: Element | null) =>
      image?.hasAttribute(BLOCKED_IMAGE_ATTRIBUTE);

    it('marks a blocked image and gives it no source', () => {
      const html = `<img id="a" src="${REMOTE}/x.png" alt="Logo" width="120" height="40">`;
      const image = bodyOf(html).querySelector('#a');
      expect(isMarked(image)).toBe(true);
      expect(image?.hasAttribute('src')).toBe(false);
      expect(image?.getAttribute('alt')).toBe('Logo');
      expect(image?.getAttribute('width')).toBe('120');
      expect(image?.getAttribute('height')).toBe('40');
    });

    it('marks no image once remote images are allowed', () => {
      const image = bodyOf(`<img id="a" src="${REMOTE}/x.png">`, {
        allowRemoteImages: true,
      }).querySelector('#a');
      expect(image?.getAttribute('src')).toBe(`${REMOTE}/x.png`);
      expect(isMarked(image)).toBe(false);
    });

    it('marks an image whose source cannot load', () => {
      for (const allowRemoteImages of [false, true]) {
        const body = bodyOf(
          '<img id="r" src="f.png"><img id="p" src="//remote.exhumail.test/a.png">',
          { allowRemoteImages },
        );
        expect(isMarked(body.querySelector('#r'))).toBe(true);
        expect(isMarked(body.querySelector('#p'))).toBe(true);
      }
    });

    it('leaves an image with a kept source unmarked', () => {
      const body = bodyOf(
        `<img id="d" src="${DATA_IMAGE}">` +
          `<img id="s" srcset="${DATA_IMAGE} 1x" src="${REMOTE}/x.png">`,
      );
      expect(body.querySelector('#d')?.getAttribute('src')).toBe(DATA_IMAGE);
      expect(isMarked(body.querySelector('#d'))).toBe(false);
      expect(body.querySelector('#s')?.getAttribute('srcset')).toBe(
        `${DATA_IMAGE} 1x`,
      );
      expect(body.querySelector('#s')?.hasAttribute('src')).toBe(false);
      expect(isMarked(body.querySelector('#s'))).toBe(false);
    });

    it('marks no image that had no source', () => {
      const image = bodyOf('<img id="n" alt="x">').querySelector('#n');
      expect(image?.hasAttribute('src')).toBe(false);
      expect(isMarked(image)).toBe(false);
    });

    it('removes a marker the mail supplies', () => {
      const body = bodyOf(
        `<img id="d" src="${DATA_IMAGE}" ${BLOCKED_IMAGE_ATTRIBUTE}>` +
          `<img id="n" ${BLOCKED_IMAGE_ATTRIBUTE}="">` +
          `<p id="p" ${BLOCKED_IMAGE_ATTRIBUTE}>x</p>`,
      );
      for (const id of ['#d', '#n', '#p']) {
        expect(isMarked(body.querySelector(id))).toBe(false);
      }
    });

    it('counts a blocked image once', () => {
      expect(sanitize(REMOTE_VECTORS + NON_REMOTE_VECTORS).heldBackUrls).toBe(
        6,
      );
    });
  });

  describe('loadable images', () => {
    it('counts only the image URLs the opt-in would load', () => {
      const html =
        `<style>@import url("${REMOTE}/import.css");</style>` +
        `<p style="background-image: url('${REMOTE}/bg.png')">x</p>` +
        `<img src="${REMOTE}/a.png"><img src="${REMOTE}/a.png">` +
        `<img src="//remote.exhumail.test/b.png">`;
      const blocked = sanitize(html);
      expect(blocked.heldBackUrls).toBeGreaterThan(blocked.loadableImages);
      expect(blocked.loadableImages).toBe(1);
      expect(sanitize(html, { allowRemoteImages: true }).loadableImages).toBe(
        0,
      );
    });

    it('leaves it at zero when only CSS references were held back', () => {
      const result = sanitize(
        `<style>@import url("${REMOTE}/import.css");</style><p style="background: url(${REMOTE}/bg.png)">x</p>`,
      );
      expect(result.heldBackUrls).toBeGreaterThan(0);
      expect(result.loadableImages).toBe(0);
    });

    it('counts SVG images, which the opt-in loads', () => {
      const result = sanitize(
        `<svg width="1" height="1"><image href="${REMOTE}/s.png"/></svg>`,
      );
      expect(result.loadableImages).toBe(1);
    });
  });

  describe('body presentation', () => {
    const bodyStyleOf = (html: string) => {
      const probe = document.createElement('div');
      probe.setAttribute('style', sanitize(html).bodyStyle);
      return probe.style;
    };

    it('carries bgcolor, text and style of the body onto the frame body', () => {
      const html =
        '<html><body bgcolor="#102030" text="#405060" style="margin: 0"><p id="p">Hi</p></body></html>';
      const style = bodyStyleOf(html);
      expect(style.backgroundColor).toBe('rgb(16, 32, 48)');
      expect(style.color).toBe('rgb(64, 80, 96)');
      expect(style.margin).toBe('0px');
      expect(sanitize(html).body).toBe('<p id="p">Hi</p>');
    });

    it('accepts colours without a hash and by name', () => {
      const style = bodyStyleOf(
        '<body bgcolor="ffffff" text="navy"><p>Hi</p></body>',
      );
      expect(style.backgroundColor).toBe('rgb(255, 255, 255)');
      expect(style.color).toBe('navy');
    });

    it('ignores values that are not colours', () => {
      const result = sanitize(
        '<body bgcolor="red;background:url(x)" text="expression(1)"><p>Hi</p></body>',
      );
      expect(result.bodyStyle).toBe('');
      expect(result.body).toBe('<p>Hi</p>');
    });

    it('neutralises the body style like any other style', () => {
      const result = sanitize(
        `<body style="background-image: url('${REMOTE}/bg.png'); color: red"><p>Hi</p></body>`,
      );
      expect(result.bodyStyle).not.toContain(REMOTE);
      expect(result.bodyStyle).toContain('color: red');
      expect(result.heldBackUrls).toBe(1);
    });

    it('carries a data or cid background of the body', () => {
      expect(
        sanitize(`<body background="${DATA_IMAGE}"><p>Hi</p></body>`).bodyStyle,
      ).toContain(`background-image: url("${DATA_IMAGE}")`);
      expect(
        sanitize('<body background="cid:pixel@example.com"><p>Hi</p></body>')
          .bodyStyle,
      ).toContain(PIXEL_URI);
    });

    it('adds no declaration from a body background that breaks out of its url', () => {
      const html = `<body background="data:image/png,&#12;);background-image:url(${REMOTE}/bg.png);--x:("><p>Hi</p></body>`;
      for (const allowRemoteImages of [false, true]) {
        const result = sanitize(html, { allowRemoteImages });
        expect(result.body).toBe('<p>Hi</p>');
        expect(result.bodyStyle).toBe('');
        expect(result.heldBackUrls).toBe(0);
      }
    });

    it('keeps a quote in the body background inside its url', () => {
      const style = bodyStyleOf(
        `<body background="data:image/png,&quot;), url(&quot;${REMOTE}/bg.png"><p>Hi</p></body>`,
      );
      expect(style.backgroundImage).toMatch(/^url\("data:[^"]*"\)$/);
    });

    it('lets the body style override its background attribute', () => {
      const style = bodyStyleOf(
        `<body background="${DATA_IMAGE}" style="background-image: none"><p>Hi</p></body>`,
      );
      expect(style.backgroundImage).toBe('none');
    });

    it('drops the body background when the browser cannot parse CSS', () => {
      vi.spyOn(
        window.document.implementation,
        'createHTMLDocument',
      ).mockImplementation(() => {
        throw new Error('no inert document');
      });
      expect(
        sanitize(`<body background="${DATA_IMAGE}"><p>Hi</p></body>`).bodyStyle,
      ).toBe('');
    });

    it('drops and counts a remote background of the body, even after the opt-in', () => {
      const html = `<body background="${REMOTE}/bg.png"><p>Hi</p></body>`;
      const blocked = sanitize(html);
      expect(blocked.bodyStyle).toBe('');
      expect(blocked.heldBackUrls).toBe(1);
      expect(blocked.loadableImages).toBe(0);
      expect(sanitize(html, { allowRemoteImages: true }).bodyStyle).toBe('');
    });

    it('leaves the body unwrapped', () => {
      expect(sanitize('<body bgcolor="#102030"><p>Hi</p></body>').body).toBe(
        '<p>Hi</p>',
      );
    });

    it('has no body style without presentation', () => {
      expect(sanitize('<body class="x"><p>Hi</p></body>').bodyStyle).toBe('');
    });

    it('marks text of a body with presentation', () => {
      const result = sanitize('<body bgcolor="#ffffff">Stromrechnung</body>', {
        highlightTerms: ['strom'],
      });
      expect(result.body).toContain('<mark>Strom</mark>rechnung');
    });
  });

  describe('text direction', () => {
    it('carries the direction of the html or the body element', () => {
      expect(
        sanitize('<html dir="rtl"><body><p>x</p></body></html>'),
      ).toMatchObject({ direction: 'rtl', body: '<p>x</p>' });
      expect(sanitize('<body dir="rtl"><p>x</p></body>')).toMatchObject({
        direction: 'rtl',
        body: '<p>x</p>',
      });
    });

    it('accepts ltr, rtl and auto in any case and with spaces around', () => {
      expect(sanitize('<body dir=" RTL "><p>x</p></body>').direction).toBe(
        'rtl',
      );
      expect(sanitize('<body dir="Auto"><p>x</p></body>').direction).toBe(
        'auto',
      );
      expect(sanitize('<html dir="LTR"><p>x</p></html>').direction).toBe('ltr');
    });

    it('reads an entity-encoded value as the browser does', () => {
      expect(sanitize('<body dir="&#114;tl"><p>x</p></body>').direction).toBe(
        'rtl',
      );
    });

    it('drops any other value', () => {
      for (const value of ['', 'up', 'rtl;color:red', 'r tl']) {
        expect(sanitize(`<body dir="${value}"><p>x</p></body>`).direction).toBe(
          '',
        );
      }
    });

    it('lets the body direction win over the html direction', () => {
      expect(
        sanitize('<html dir="ltr"><body dir="rtl"><p>x</p></body></html>')
          .direction,
      ).toBe('rtl');
      expect(
        sanitize('<html dir="rtl"><body dir="ltr"><p>x</p></body></html>')
          .direction,
      ).toBe('ltr');
    });

    it('keeps the html direction when the body direction is not valid', () => {
      expect(
        sanitize('<html dir="rtl"><body dir="up"><p>x</p></body></html>')
          .direction,
      ).toBe('rtl');
    });

    it('has no direction when the mail sets none', () => {
      expect(sanitize('<p dir="rtl">x</p>').direction).toBe('');
    });

    it('keeps the dir attribute of an element in the body', () => {
      expect(sanitize('<p dir="rtl">x</p>').body).toBe('<p dir="rtl">x</p>');
    });
  });

  describe('base elements', () => {
    const BASE_START_TAG = /<base[\t\n\f\r />]/i;
    function parsedMarkup(html: string): string[] {
      const parse = vi.spyOn(DOMParser.prototype, 'parseFromString');
      sanitize(html);
      return parse.mock.calls.map(([markup]) => markup);
    }

    it('keeps them away from the parser, which the app policy reports', () => {
      const markup = parsedMarkup(
        `<BASE target="_top" href="${REMOTE}/a>b"><p>kept</p><base href='${REMOTE}/'>`,
      );
      expect(markup).not.toContainEqual(expect.stringMatching(BASE_START_TAG));
      expect(sanitize(`<BASE href="${REMOTE}/a>b"><p>kept</p>`).body).toBe(
        '<p>kept</p>',
      );
    });

    it('catches a base element with a stray quote in its attributes', () => {
      expect(parsedMarkup('<base x"y><p>kept</p>')).not.toContainEqual(
        expect.stringMatching(BASE_START_TAG),
      );
    });

    it('keeps the text after an apostrophe in a base element', () => {
      const result = sanitize(
        "<base href=x'y><p>Don't lose this</p><p>second</p>",
      );
      expect(result.body).toBe("<p>Don't lose this</p><p>second</p>");
    });

    it('leaves other elements that start with base alone', () => {
      const [markup] = parsedMarkup(
        '<base-foo>x</base-foo><basefoo>y</basefoo>',
      );
      expect(markup).toContain('<base-foo>');
      expect(markup).toContain('<basefoo>');
    });

    it.each([
      [
        'a textarea',
        '<textarea name="t"><base href="x"></textarea>',
        '<textarea name="t"><basefont href="x"></textarea>',
      ],
      [
        'a title',
        '<title lang="en"><base href="x"></title>',
        '<title lang="en"><basefont href="x"></title>',
      ],
      [
        'an attribute value',
        '<p title="<base href=x>" class="c">y</p>',
        '<p title="<basefont href=x>" class="c">y</p>',
      ],
    ])(
      'renames a base start tag inside %s and nothing else',
      (_, html, renamed) => {
        expect(hideBaseElements(html)).toBe(renamed);
      },
    );

    it('keeps a style element after a base element in the head', () => {
      const result = sanitize(
        '<html><head><base href="x"><style>p{color:red}</style></head><body><p>x</p></body></html>',
      );
      expect(result.head).toContain('color: red');
    });
  });

  it.each([
    `<html><head><style>p{color:red}</style></head><frameset><frame src="${REMOTE}/fr.html"></frameset></html>`,
    '<frameset></frameset>',
  ])('survives a document without a body: %s', (html) => {
    const result = sanitize(html);
    expect(result.body).not.toContain('frame');
    expect(result.body).not.toContain(REMOTE);
    expect(result.heldBackUrls).toBe(0);
  });
});
