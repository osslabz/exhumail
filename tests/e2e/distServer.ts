import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStaticServer } from '../../scripts/server/staticServer.ts';

export const DIST = fileURLToPath(new URL('../../dist', import.meta.url));

export interface DistServer {
  url: string;
  /** Changes the bytes of sw.js, which is all a browser needs to see a new version. */
  publishUpdate(): void;
  close(): Promise<void>;
}

/** A copy of dist/ on a free port. Playwright cannot route the browser's update check of sw.js, so a test serves its own. */
export async function serveDistCopy(): Promise<DistServer> {
  const root = mkdtempSync(join(tmpdir(), 'exhumail-dist-'));
  cpSync(DIST, root, { recursive: true });
  const server = createStaticServer(root);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  const worker = join(root, 'sw.js');
  const original = readFileSync(worker, 'utf8');
  return {
    url: `http://localhost:${port}/`,
    publishUpdate: () => writeFileSync(worker, `${original}\n// next`),
    close: async () => {
      // Chromium may hold a preconnected socket that never sends a request, and close() waits for it.
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      rmSync(root, { recursive: true, force: true });
    },
  };
}
