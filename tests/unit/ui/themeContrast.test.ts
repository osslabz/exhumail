import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const THEME = readFileSync(
  join(import.meta.dirname, '../../../src/ui/theme.css'),
  'utf8',
);

type Tokens = ReadonlyMap<string, string>;

function hexTokens(block: string): Tokens {
  return new Map(
    [...block.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map(
      ([, name = '', value = '']) => [name, value.toLowerCase()],
    ),
  );
}

function rootBlock(css: string): string {
  const match = /:root\s*\{([^}]*)\}/.exec(css);
  if (!match?.[1]) throw new Error('theme.css has no :root block');
  return match[1];
}

function darkBlock(css: string): string {
  const start = css.indexOf('@media (prefers-color-scheme: dark)');
  if (start < 0) throw new Error('theme.css has no dark scheme');
  return rootBlock(css.slice(start));
}

const light = hexTokens(rootBlock(THEME));
const dark: Tokens = new Map([...light, ...hexTokens(darkBlock(THEME))]);

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const [red = 0, green = 0, blue = 0] = channels;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(tokens: Tokens, front: string, back: string): number {
  const [a, b] = [front, back].map((name) => {
    const hex = tokens.get(name);
    if (!hex) throw new Error(`theme.css has no hex value for ${name}`);
    return luminance(hex);
  });
  const lighter = Math.max(a ?? 0, b ?? 0);
  const darker = Math.min(a ?? 0, b ?? 0);
  return (lighter + 0.05) / (darker + 0.05);
}

describe.each([
  ['light', light],
  ['dark', dark],
])('the %s theme', (_scheme, tokens) => {
  it.each(['--selected', '--selected-inactive', '--pane', '--bg'])(
    'keeps muted text readable on %s',
    (background) => {
      expect(contrast(tokens, '--muted', background)).toBeGreaterThanOrEqual(
        4.5,
      );
    },
  );

  it.each(['--control-hover', '--control-active'])(
    'keeps hovered and pressed control text readable on %s',
    (background) => {
      expect(contrast(tokens, '--fg', background)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(['--pane', '--selected-inactive'])(
    'sets the unfocused selection outline apart from %s',
    (background) => {
      expect(contrast(tokens, '--muted', background)).toBeGreaterThanOrEqual(3);
    },
  );

  it.each(['--pane', '--selected'])(
    'sets the focus ring apart from %s',
    (background) => {
      expect(contrast(tokens, '--accent', background)).toBeGreaterThanOrEqual(
        3,
      );
    },
  );
});
