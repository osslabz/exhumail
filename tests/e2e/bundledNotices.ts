import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const BUNDLED_COMPONENTS = [
  '@sqlite.org/sqlite-wasm',
  'comlink',
  'dompurify',
  'postal-mime',
  'svelte',
  'workbox-window',
] as const;

// Packages whose license text ships in the hosted build. sqlite-wasm has no
// license file, so NOTICE alone covers it.
export const HOSTED_LICENSE_PACKAGES = [
  'comlink',
  'dompurify',
  'postal-mime',
  'svelte',
  'workbox-window',
] as const;

// The single-file build stubs out service worker registration, so it has no Workbox.
export const SINGLE_LICENSE_PACKAGES = HOSTED_LICENSE_PACKAGES.filter(
  (name) => name !== 'workbox-window',
);

export function readNotice(): string {
  return readFileSync(
    fileURLToPath(new URL('../../NOTICE', import.meta.url)),
    'utf8',
  );
}

// The paragraph of NOTICE that names the component, by its first words.
export function componentNotice(component: string): string | undefined {
  return readNotice()
    .split(/\n\s*\n/)
    .find((paragraph) => paragraph.startsWith(component));
}

export function componentsMissingFrom(output: string): string[] {
  return BUNDLED_COMPONENTS.filter((component) => {
    const notice = componentNotice(component);
    return notice === undefined || !output.includes(notice);
  });
}
