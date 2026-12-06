import { expect, type Locator, type Page } from '@playwright/test';
import { control } from './controls';

/** The message row whose subject is exactly this text. */
export const rowBySubject = (page: Page, subject: string): Locator =>
  page.getByTestId('message-row').filter({
    has: page.getByTestId('row-subject').getByText(subject, { exact: true }),
  });

/** The message row at this position in the list. */
export const rowAt = (page: Page, index: number): Locator =>
  page.locator(`[data-testid="message-row"][data-index="${index}"]`);

export const searchInput = (page: Page): Locator => control(page, 'search');

/** Clicks the message's row and waits until the reader shows it. */
export async function openMessage(page: Page, subject: string): Promise<void> {
  await rowBySubject(page, subject).click();
  await expect(page.getByTestId('header-subject')).toHaveText(subject);
}
