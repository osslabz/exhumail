import {
  bundledComponents,
  componentNotice,
} from '../../../build/bundledComponents.ts';
import type { BuildFlavor } from '../../../src/buildFlavor.ts';
import { capture } from '../../../src/core/indexedAccess.ts';

export function licensedComponentNames(flavor: BuildFlavor): string[] {
  return bundledComponents(flavor)
    .filter(({ licenseFile }) => licenseFile !== undefined)
    .map(({ name }) => name);
}

export function componentsMissingFrom(
  output: string,
  flavor: BuildFlavor,
): string[] {
  return bundledComponents(flavor)
    .map(({ name }) => name)
    .filter((name) => {
      const notice = componentNotice(name);
      return notice === undefined || !output.includes(notice);
    });
}

export function licenseHeadings(text: string): string[] {
  return [...text.matchAll(/^## (\S+) - /gm)]
    .map((heading) => capture(heading, 1))
    .sort();
}
