import { expect, type Locator } from '@playwright/test';
import { defined } from '../../shared/defined';

/** The element's box on the page; fails the test when the element has none. */
export async function boxOf(
  locator: Locator,
  what: string,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await locator.boundingBox();
  expect(box, `a box for ${what}`).not.toBeNull();
  return defined(box, `a box for ${what}`);
}
