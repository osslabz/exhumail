// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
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
  it('keeps inline styles and style elements', () => {
    const { head, body } = sanitize(
      '<html><head><style>.a{color:red}</style></head><body><p class="a" style="color: blue">x</p></body></html>',
    );
    expect(head).toContain('<style>.a{color:red}</style>');
    expect(body).toContain('style="color: blue"');
    expect(body).not.toContain('<style');
  });

  it('puts only style elements into the head', () => {
    const { head } = sanitize(
      '<html><head><title>t</title><meta charset="x"><style>p{}</style></head><body>b</body></html>',
    );
    expect(head).toBe('<style>p{}</style>');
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

  it('resolves cid images to data URIs', () => {
    const body = bodyOf(
      '<img id="known" src="cid:pixel@example.com"><img id="unknown" src="cid:other@example.com">',
    );
    expect(body.querySelector('#known')?.getAttribute('src')).toBe(PIXEL_URI);
    expect(body.querySelector('#unknown')?.hasAttribute('src')).toBe(false);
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
  });

  it('drops remote and relative image URLs by default', () => {
    const result = sanitize(REMOTE_VECTORS + NON_REMOTE_VECTORS);
    expect(result.body).not.toContain('exhumail.test');
    expect(result.body).not.toContain('f.png');
    expect(result.remoteImages).toBe(5);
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
    expect(result.remoteImages).toBe(0);
  });

  it('counts held-back remote URLs of a srcset one by one and keeps the rest', () => {
    const html = `<img srcset="${DATA_IMAGE} 1x, ${REMOTE}/a.png 2x, ${REMOTE}/b.png 3x">`;
    const blocked = sanitize(html);
    expect(blocked.remoteImages).toBe(2);
    expect(blocked.body).toContain(`srcset="${DATA_IMAGE} 1x"`);
    expect(blocked.body).not.toContain('exhumail.test');
  });

  it('treats scheme spellings the URL parser accepts as remote', () => {
    const result = sanitize(
      `<img src="HTTPS://remote.exhumail.test/a.png"><img src="ht&#9;tps://remote.exhumail.test/b.png"><img src="https:remote.exhumail.test/c.png">`,
    );
    expect(result.body).not.toContain('exhumail.test');
    expect(result.remoteImages).toBe(3);
  });

  it('drops an input image source and counts it', () => {
    const result = sanitize(`<input type="image" src="${REMOTE}/in.png">`);
    expect(result.body).not.toContain('exhumail.test');
    expect(result.remoteImages).toBe(1);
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

  describe('CSS URLs', () => {
    const css = (mode: boolean) =>
      sanitize(
        `<style>@import url("${REMOTE}/a.css"); .a { background: url(${REMOTE}/b.png) } .b { background: url(//remote.exhumail.test/c.png) } .c { background: url(x.png) } .d { background: url(${DATA_IMAGE}) }</style>` +
          `<p style="background: url(${REMOTE}/d.png); color: red">x</p>`,
        { allowRemoteImages: mode },
      );

    it.each([false, true])(
      'neutralises CSS URLs and imports with allowRemoteImages %s',
      (mode) => {
        const { head, body } = css(mode);
        const out = head + body;
        expect(out).not.toContain('@import');
        expect(out).not.toContain('exhumail.test');
        expect(out).not.toContain('x.png');
        expect(out).toContain(`url(${DATA_IMAGE})`);
        expect(out).toContain('url("data:,")');
        expect(out).toContain('color: red');
      },
    );

    it('does not count CSS URLs as remote images', () => {
      expect(css(false).remoteImages).toBe(0);
    });

    it('neutralises a style element inside the body and inside svg', () => {
      const { body } = sanitize(
        `<p>x</p><style>p { background: url(${REMOTE}/a.png) }</style><svg><style>rect { fill: url(${REMOTE}/b.png) }</style></svg>`,
      );
      expect(body).not.toContain('exhumail.test');
    });
  });

  it('marks query terms in text, not in markup', () => {
    const { head, body } = sanitize(
      '<style>.rechnung{}</style><p title="Rechnung">Stromrechnung <b>Rechnung</b></p>',
      { highlightTerms: ['rechnung'] },
    );
    expect(body.match(/<mark>/g)).toHaveLength(2);
    expect(body).toContain('title="Rechnung"');
    expect(body).toContain('Strom<mark>rechnung</mark>');
    expect(head + body).toContain('<style>.rechnung{}</style>');
  });

  it('escapes text around a mark', () => {
    const { body } = sanitize('<p>a &lt;b&gt; rechnung &amp; c</p>', {
      highlightTerms: ['rechnung'],
    });
    expect(body).toBe('<p>a &lt;b&gt; <mark>rechnung</mark> &amp; c</p>');
  });

  it('returns empty parts for empty input', () => {
    expect(sanitize('')).toEqual({ head: '', body: '', remoteImages: 0 });
  });
});
