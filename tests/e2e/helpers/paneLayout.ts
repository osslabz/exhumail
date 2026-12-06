import type { Locator, Page } from '@playwright/test';
import type { PaneLayout } from '../../../src/ui/layout/paneLayout';
import { defined } from '../../shared/defined';
import { boxOf } from './boxes';

/** Drags the handle sideways by `dx` pixels from its center. */
export async function dragBy(
  page: Page,
  handle: Locator,
  dx: number,
): Promise<void> {
  const box = await boxOf(handle, 'the drag handle');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 5 });
  await page.mouse.up();
}

/** The pane layout the app keeps in localStorage. */
export async function storedLayout(page: Page): Promise<Partial<PaneLayout>> {
  const raw = await page.evaluate(() =>
    localStorage.getItem('exhumail:layout'),
  );
  return JSON.parse(
    defined(raw, 'a stored pane layout'),
  ) as Partial<PaneLayout>;
}
