import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStaticServer } from './server/staticServer.ts';

const PORT = 8086;
const MOUNT = 'exhumail';

if (!existsSync('dist/index.html')) {
  throw new Error('dist/ is missing; run `npm run build` first');
}

const siteRoot = mkdtempSync(join(tmpdir(), 'exhumail-subpath-'));
cpSync('dist', join(siteRoot, MOUNT), { recursive: true });

const server = createStaticServer(siteRoot);

function shutdown(): void {
  server.close();
  rmSync(siteRoot, { recursive: true, force: true });
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, () => {
  console.log(`serving dist/ at http://localhost:${PORT}/${MOUNT}/`);
});
