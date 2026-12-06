import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { defined } from '../../shared/defined';
import { control } from './controls';

interface FixtureFile {
  path: string;
  base64: string;
}

export interface FolderAccessCall {
  call:
    | 'showDirectoryPicker'
    | 'queryPermission'
    | 'requestPermission'
    | 'createWritable'
    | 'removeEntry'
    | 'remove'
    | 'move'
    | 'getFileHandle'
    | 'getDirectoryHandle';
  mode?: string;
}

export interface OpfsEntryState {
  path: string;
  kind: 'file' | 'directory';
  size?: number;
  lastModified?: number;
  sha256?: string;
}

type PickerWindow = Window & {
  __pickerTarget?: string | null;
  __recordFolderAccess?: (call: FolderAccessCall) => void;
};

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
  name = defined(fixtureDir.split(/[\\/]/).pop(), 'a fixture folder name'),
): Promise<void> {
  await page.evaluate(
    async ({ name, files }) => {
      const root = await navigator.storage.getDirectory();
      const target = await root.getDirectoryHandle(name, { create: true });
      for (const { path, base64 } of files) {
        const parts = path.split('/');
        const fileName = parts.pop();
        if (fileName === undefined) throw new Error(`${path} names no file.`);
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
    (window as PickerWindow).showDirectoryPicker = async (options?: {
      mode?: string;
    }) => {
      (window as PickerWindow).__recordFolderAccess?.({
        call: 'showDirectoryPicker',
        mode: options?.mode,
      });
      const target = (window as PickerWindow).__pickerTarget;
      if (target == null) {
        throw new DOMException('The user aborted a request.', 'AbortError');
      }
      const root = await navigator.storage.getDirectory();
      return root.getDirectoryHandle(target);
    };
  });
}

/** Records handle permission queries and writes, calling through, from the next navigation; returns the live list. */
export async function recordFolderAccess(
  page: Page,
): Promise<FolderAccessCall[]> {
  const calls: FolderAccessCall[] = [];
  await page.exposeFunction(
    '__recordFolderAccess',
    (call: FolderAccessCall) => {
      calls.push(call);
    },
  );
  await page.addInitScript(() => {
    type Options = { mode?: string; create?: boolean } | undefined;
    type Details = Omit<FolderAccessCall, 'call'>;
    function observe(
      prototype: object,
      name: FolderAccessCall['call'],
      detailsOf: (args: unknown[]) => Details | undefined = () => ({}),
    ): void {
      const methods = prototype as Record<string, unknown>;
      const original = methods[name];
      if (typeof original !== 'function') return;
      methods[name] = function (this: unknown, ...args: unknown[]) {
        const details = detailsOf(args);
        if (details) {
          (window as PickerWindow).__recordFolderAccess?.({
            call: name,
            ...details,
          });
        }
        return original.apply(this, args) as unknown;
      };
    }
    const withMode = (args: unknown[]) => ({
      mode: (args[0] as Options)?.mode,
    });
    const whenCreating = (args: unknown[]) =>
      (args[1] as Options)?.create ? {} : undefined;

    observe(FileSystemHandle.prototype, 'queryPermission', withMode);
    observe(FileSystemHandle.prototype, 'requestPermission', withMode);
    observe(FileSystemHandle.prototype, 'remove');
    observe(FileSystemHandle.prototype, 'move');
    observe(FileSystemFileHandle.prototype, 'createWritable');
    observe(FileSystemDirectoryHandle.prototype, 'removeEntry');
    observe(FileSystemDirectoryHandle.prototype, 'getFileHandle', whenCreating);
    observe(
      FileSystemDirectoryHandle.prototype,
      'getDirectoryHandle',
      whenCreating,
    );
  });
  return calls;
}

export async function setPickerTarget(
  page: Page,
  name: string | null,
): Promise<void> {
  await page.evaluate((target) => {
    (window as PickerWindow).__pickerTarget = target;
  }, name);
}

/** Copies the fixture into OPFS and opens it through the stubbed picker. */
export async function pickFromOpfs(
  page: Page,
  fixtureDir: string,
): Promise<void> {
  await copyFixtureToOpfs(page, fixtureDir);
  await setPickerTarget(
    page,
    defined(fixtureDir.split('/').pop(), 'a fixture folder name'),
  );
  await control(page, 'openFolder').click();
  await expect(page.getByTestId('folder-tree')).toBeVisible();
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
      const fileName = parts.pop();
      if (fileName === undefined) throw new Error('The path names no file.');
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

/** Every entry below the OPFS directory `name`, sorted by path. */
export async function readOpfsFolder(
  page: Page,
  name: string,
): Promise<OpfsEntryState[]> {
  return page.evaluate(async (folderName) => {
    const entries: OpfsEntryState[] = [];
    async function walk(
      directory: FileSystemDirectoryHandle,
      prefix: string,
    ): Promise<void> {
      for await (const [entryName, handle] of directory.entries()) {
        const path = prefix + entryName;
        if (handle.kind === 'directory') {
          entries.push({ path, kind: 'directory' });
          await walk(handle, `${path}/`);
          continue;
        }
        const file = await handle.getFile();
        const digest = await crypto.subtle.digest(
          'SHA-256',
          await file.arrayBuffer(),
        );
        entries.push({
          path,
          kind: 'file',
          size: file.size,
          lastModified: file.lastModified,
          sha256: Array.from(new Uint8Array(digest), (byte) =>
            byte.toString(16).padStart(2, '0'),
          ).join(''),
        });
      }
    }
    const root = await navigator.storage.getDirectory();
    await walk(await root.getDirectoryHandle(folderName), '');
    return entries.sort((a, b) => (a.path < b.path ? -1 : 1));
  }, name);
}
