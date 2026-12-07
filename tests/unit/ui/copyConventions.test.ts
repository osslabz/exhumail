import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '../../..');

const CONTRACTION = /\b\w+n't\b|\b(?:isn|aren|wasn|doesn|don|can|won)'t\b/i;
// Three dots before a name, a bracket or a dot spread a value.
const THREE_DOTS = /[^.]\.\.\.(?![\w[({.])/;

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(svelte|ts)$/.test(entry.name))
    .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)));
}

const FILES = [
  ...sourceFiles('src/ui'),
  ...sourceFiles('src/probe'),
  ...sourceFiles('src/core'),
  ...sourceFiles('src/worker'),
  'index.html',
  'probe.html',
];

const blankOut = (comment: string) => comment.replace(/[^\n]/g, ' ');

// Blanking keeps the line numbers right; a // after a colon is part of a URL and stays.
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, blankOut)
    .replace(/<!--[\s\S]*?-->/g, blankOut)
    .replace(/(?<!:)\/\/.*$/gm, blankOut);
}

function linesMatching(pattern: RegExp): string[] {
  return FILES.flatMap((file) =>
    withoutComments(readFileSync(join(ROOT, file), 'utf8'))
      .split('\n')
      .flatMap((line, index) =>
        pattern.test(line) ? [`${file}:${index + 1}: ${line.trim()}`] : [],
      ),
  );
}

describe('UI copy conventions', () => {
  it('reads sources from every place it checks', () => {
    expect(FILES).toContain('src/ui/App.svelte');
    expect(FILES).toContain('src/probe/main.ts');
    expect(FILES).toContain('src/core/index/indexer.ts');
    expect(FILES).toContain('src/worker/indexSession.ts');
  });

  it('writes no contractions', () => {
    expect(linesMatching(CONTRACTION)).toEqual([]);
  });

  it('writes an ellipsis as one character', () => {
    expect(linesMatching(THREE_DOTS)).toEqual([]);
  });
});
