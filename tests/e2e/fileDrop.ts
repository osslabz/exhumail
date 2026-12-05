import type { Page } from '@playwright/test';

export interface DropResult {
  dragoverCancelled: boolean;
  dropCancelled: boolean;
  dropEffect: DataTransfer['dropEffect'];
}

/** Chromium and WebKit ignore `dropEffect` set on a scripted DataTransfer; only Firefox reports what handlers set. */
export const reportsDropEffect = (browserName: string): boolean =>
  browserName === 'firefox';

/** Fires dragover and drop with one file at the first `selector` match, since Playwright cannot perform a real drop. */
export function dropFileOn(page: Page, selector: string): Promise<DropResult> {
  return page.evaluate((selector) => {
    const element = document.querySelector(selector);
    if (!element) throw new Error(`No element matches ${selector}`);
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['x'], 'note.txt'));
    // A desktop file drag reaches dragover with a copy effect.
    dataTransfer.dropEffect = 'copy';
    const cancelled = (type: 'dragover' | 'drop') =>
      !element.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }),
      );
    const dragoverCancelled = cancelled('dragover');
    const { dropEffect } = dataTransfer;
    return {
      dragoverCancelled,
      dropCancelled: cancelled('drop'),
      dropEffect,
    };
  }, selector);
}
