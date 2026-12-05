import { readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { bundledComponents, readNotice } from './bundledComponents.ts';
import type { BuildFlavor } from '../src/buildFlavor.ts';

// Vite writes the licenses of the main bundle only, so the components that ship elsewhere, such as in the workers, are added here.
function missingLicenses(flavor: BuildFlavor, written: string): string {
  const lines = written.split('\n');
  return bundledComponents(flavor)
    .flatMap(({ name, version, license, licenseFile }) => {
      if (
        licenseFile === undefined ||
        lines.some((line) => line.startsWith(`## ${name} - `))
      ) {
        return [];
      }
      const text = readFileSync(licenseFile, 'utf8').trim();
      return [`\n## ${name} - ${version} (${license})\n\n${text}\n`];
    })
    .join('');
}

// Runs after the bundle is written because Vite emits its license file after every plugin's generateBundle.
export function noticesPlugin(
  flavor: BuildFlavor,
  licensesFile: string,
): Plugin {
  const notice = readNotice();
  return {
    name: 'exhumail-notices',
    apply: 'build',
    writeBundle(options, bundle) {
      const directory = options.dir;
      if (!directory) return;
      const licensesPath = join(directory, licensesFile);
      appendFileSync(
        licensesPath,
        missingLicenses(flavor, readFileSync(licensesPath, 'utf8')),
      );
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
