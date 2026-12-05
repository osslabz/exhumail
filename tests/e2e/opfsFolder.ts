import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { Page } from '@playwright/test';

interface FixtureFile {
  path: string;
  base64: string;
}

type PickerWindow = Window & { __pickerTarget?: string | null };

function readFixtureFiles(dir: string): FixtureFile[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const absolute = join(entry.parentPath, entry.name);
      return {
        path: relative(dir, absolute).split(sep).join('/'),
        base64: readFileSync(absolute).toString('base64'),
      };
    });
}

/** Writes the fixture into an OPFS directory named `name`, the fixture's own name by default. */
export async function copyFixtureToOpfs(
  page: Page,
  fixtureDir: string,
  name = fixtureDir.split(/[\\/]/).pop()!,
): Promise<void> {
  await page.evaluate(
    async ({ name, files }) => {
      const root = await navigator.storage.getDirectory();
      const target = await root.getDirectoryHandle(name, { create: true });
      for (const { path, base64 } of files) {
        const parts = path.split('/');
        const fileName = parts.pop()!;
        let directory = target;
        for (const part of parts) {
          directory = await directory.getDirectoryHandle(part, {
            create: true,
          });
        }
        const file = await directory.getFileHandle(fileName, { create: true });
        const writable = await file.createWritable();
        await writable.write(
          Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)),
        );
        await writable.close();
      }
    },
    { name, files: readFixtureFiles(fixtureDir) },
  );
}

export async function removeOpfsFolder(
  page: Page,
  name: string,
): Promise<void> {
  await page.evaluate(async (folderName) => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(folderName, { recursive: true });
  }, name);
}

/** Replaces only the native dialog, which Playwright can't drive. Call before `goto`. */
export async function stubDirectoryPicker(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as PickerWindow).showDirectoryPicker = async () => {
      const target = (window as PickerWindow).__pickerTarget;
      if (target == null) {
        throw new DOMException('The user aborted a request.', 'AbortError');
      }
      const root = await navigator.storage.getDirectory();
      return root.getDirectoryHandle(target);
    };
  });
}

export async function setPickerTarget(
  page: Page,
  name: string | null,
): Promise<void> {
  await page.evaluate((target) => {
    (window as PickerWindow).__pickerTarget = target;
  }, name);
}

/** Replaces the contents of a file inside an OPFS folder, as another program rewriting a mailbox would. */
export async function writeOpfsFile(
  page: Page,
  folderName: string,
  path: string,
  bytes: Uint8Array,
): Promise<void> {
  await page.evaluate(
    async ({ folderName, parts, base64 }) => {
      const root = await navigator.storage.getDirectory();
      let directory = await root.getDirectoryHandle(folderName);
      const fileName = parts.pop()!;
      for (const part of parts) {
        directory = await directory.getDirectoryHandle(part);
      }
      const handle = await directory.getFileHandle(fileName);
      const writable = await handle.createWritable();
      await writable.write(
        Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)),
      );
      await writable.close();
    },
    {
      folderName,
      parts: path.split('/'),
      base64: Buffer.from(bytes).toString('base64'),
    },
  );
}
