import { readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import type { BuildFlavor } from './cspPolicies.ts';

const ROOT = new URL('../', import.meta.url);

// Vite collects licenses from the main bundle only. These packages end up in the worker bundle.
const WORKER_PACKAGES = [{ name: 'postal-mime', licenseFile: 'LICENSE.txt' }];

function workerLicenses(): string {
  return WORKER_PACKAGES.map(({ name, licenseFile }) => {
    const directory = new URL(`node_modules/${name}/`, ROOT);
    const pkg = JSON.parse(
      readFileSync(new URL('package.json', directory), 'utf8'),
    ) as { version: string; license: string };
    const text = readFileSync(new URL(licenseFile, directory), 'utf8').trim();
    return `\n## ${name} - ${pkg.version} (${pkg.license})\n\n${text}\n`;
  }).join('');
}

// Runs after the bundle is written because Vite emits its license file after every plugin's generateBundle.
export function noticesPlugin(
  flavor: BuildFlavor,
  licensesFile: string,
): Plugin {
  const notice = readFileSync(new URL('NOTICE', ROOT), 'utf8');
  return {
    name: 'exhumail-notices',
    apply: 'build',
    writeBundle(options, bundle) {
      const directory = options.dir;
      if (!directory) return;
      const licensesPath = join(directory, licensesFile);
      appendFileSync(licensesPath, workerLicenses());
      if (flavor === 'hosted') {
        writeFileSync(join(directory, 'NOTICE'), notice);
        return;
      }
      // An HTML comment cannot contain its own terminator.
      const comment =
        `${notice}\n${readFileSync(licensesPath, 'utf8')}`.replaceAll(
          '-->',
          '-- >',
        );
      rmSync(licensesPath);
      for (const file of Object.keys(bundle).filter((name) =>
        name.endsWith('.html'),
      )) {
        const path = join(directory, file);
        writeFileSync(
          path,
          readFileSync(path, 'utf8').replace(
            /^<!doctype html>/i,
            (doctype) => `${doctype}\n<!--\n${comment}-->`,
          ),
        );
      }
    },
  };
}
