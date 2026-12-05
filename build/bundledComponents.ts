import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BuildFlavor } from '../src/buildFlavor.ts';

export interface BundledComponent {
  name: string;
  version: string;
  license: string;
  licenseFile: string | undefined;
}

const REPOSITORY_ROOT = fileURLToPath(new URL('../', import.meta.url));
// The prefixes Vite's license plugin accepts, so both name the same file.
const LICENSE_FILE = /^(?:license|licence|copying)/i;

// The tests cannot catch a new indirect dependency that ships only inside a worker bundle or the service worker.
const SHIPPED_OUTSIDE_DEPENDENCIES: {
  name: string;
  flavors: readonly BuildFlavor[];
}[] = [
  // The compiler is a build tool, but its runtime is in the app bundle.
  { name: 'svelte', flavors: ['hosted', 'single'] },
  // The Svelte runtime builds class attributes with it.
  { name: 'clsx', flavors: ['hosted', 'single'] },
  // vite-plugin-pwa registers the service worker with it; the single-file build has none.
  { name: 'workbox-window', flavors: ['hosted'] },
];

export function readNotice(root: string = REPOSITORY_ROOT): string {
  return readFileSync(join(root, 'NOTICE'), 'utf8');
}

// The paragraph of NOTICE that names the component, by its first words.
export function componentNotice(
  component: string,
  root: string = REPOSITORY_ROOT,
): string | undefined {
  return readNotice(root)
    .split(/\n\s*\n/)
    .find((paragraph) => paragraph.startsWith(component));
}

export function readComponent(
  name: string,
  root: string = REPOSITORY_ROOT,
): BundledComponent {
  const directory = join(root, 'node_modules', name);
  const pkg = JSON.parse(
    readFileSync(join(directory, 'package.json'), 'utf8'),
  ) as { version: string; license: string };
  const licenseFile = readdirSync(directory).find((file) =>
    LICENSE_FILE.test(file),
  );
  if (licenseFile === undefined && componentNotice(name, root) === undefined) {
    throw new Error(
      `${name} ships without a license file in node_modules/${name}/ or a paragraph in NOTICE`,
    );
  }
  return {
    name,
    version: pkg.version,
    license: pkg.license,
    licenseFile:
      licenseFile === undefined ? undefined : join(directory, licenseFile),
  };
}

export function bundledComponents(flavor: BuildFlavor): BundledComponent[] {
  const { dependencies } = JSON.parse(
    readFileSync(join(REPOSITORY_ROOT, 'package.json'), 'utf8'),
  ) as { dependencies: Record<string, string> };
  return [
    ...Object.keys(dependencies),
    ...SHIPPED_OUTSIDE_DEPENDENCIES.filter(({ flavors }) =>
      flavors.includes(flavor),
    ).map(({ name }) => name),
  ].map((name) => readComponent(name));
}
