import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  bundledComponents,
  componentNotice,
  readComponent,
  readNotice,
} from '../../../build/bundledComponents.ts';
import type { BuildFlavor } from '../../../src/buildFlavor.ts';
import { defined } from '../../shared/defined.ts';

const pkg = JSON.parse(
  readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
) as {
  dependencies: Record<string, string>;
};
const names = (flavor: BuildFlavor) =>
  bundledComponents(flavor).map(({ name }) => name);

describe('bundledComponents', () => {
  it('ships every runtime dependency in both builds', () => {
    for (const flavor of ['hosted', 'single'] as const) {
      expect(names(flavor)).toEqual(
        expect.arrayContaining(Object.keys(pkg.dependencies)),
      );
    }
  });

  it('ships the Svelte runtime in both builds and Workbox in the hosted one only', () => {
    expect(names('hosted')).toEqual(
      expect.arrayContaining(['svelte', 'clsx', 'workbox-window']),
    );
    expect(names('single')).toEqual(expect.arrayContaining(['svelte', 'clsx']));
    expect(names('single')).not.toContain('workbox-window');
  });

  it('gives every bundled component a paragraph in NOTICE', () => {
    expect(
      names('hosted').filter((name) => componentNotice(name) === undefined),
    ).toEqual([]);
  });

  it('names in NOTICE only components that ship', () => {
    const [, , ...paragraphs] = readNotice()
      .trim()
      .split(/\n\s*\n/);
    expect(
      paragraphs.filter(
        (paragraph) =>
          !names('hosted').some((name) => paragraph.startsWith(name)),
      ),
    ).toEqual([]);
  });

  it('finds the license text of a package, or none', () => {
    const byName = new Map(
      bundledComponents('hosted').map((component) => [
        component.name,
        component,
      ]),
    );
    expect(byName.get('postal-mime')?.licenseFile).toMatch(
      /[\\/]postal-mime[\\/]LICENSE\.txt$/,
    );
    expect(byName.get('dompurify')?.licenseFile).toMatch(
      /[\\/]dompurify[\\/]LICENSE$/,
    );
    expect(
      defined(byName.get('@sqlite.org/sqlite-wasm'), 'the SQLite component')
        .licenseFile,
    ).toBeUndefined();
  });
});

describe('readComponent', () => {
  let root: string;

  function writePackage(name: string, files: Record<string, string>): void {
    const directory = join(root, 'node_modules', name);
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      join(directory, 'package.json'),
      JSON.stringify({ name, version: '1.0.0', license: 'MIT' }),
    );
    for (const [file, text] of Object.entries(files))
      writeFileSync(join(directory, file), text);
  }

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'exhumail-components-'));
    writeFileSync(
      join(root, 'NOTICE'),
      'Fixture\n\nIntro.\n\nnoticed 1.0.0\n  License: MIT\n',
    );
    writePackage('licensed', {
      'README.md': 'Readme',
      'License.md': 'MIT text',
    });
    writePackage('noticed', { 'README.md': 'Readme' });
    writePackage('copying-only', { COPYING: 'MIT text' });
    writePackage('unlicensed', { 'README.md': 'Readme' });
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('reads the facts and the license file of a package', () => {
    expect(readComponent('licensed', root)).toEqual({
      name: 'licensed',
      version: '1.0.0',
      license: 'MIT',
      licenseFile: join(root, 'node_modules', 'licensed', 'License.md'),
    });
  });

  it('accepts a package without a license file when NOTICE covers it', () => {
    expect(readComponent('noticed', root).licenseFile).toBeUndefined();
  });

  it('takes a COPYING file as the license file, as the bundler does', () => {
    expect(readComponent('copying-only', root).licenseFile).toBe(
      join(root, 'node_modules', 'copying-only', 'COPYING'),
    );
  });

  it('fails for a package with neither a license file nor a NOTICE paragraph', () => {
    expect(() => readComponent('unlicensed', root)).toThrow(
      new Error(
        'unlicensed ships without a license file in node_modules/unlicensed/ or a paragraph in NOTICE',
      ),
    );
  });
});
