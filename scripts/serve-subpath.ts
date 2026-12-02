import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';

const PORT = 8086;
const MOUNT = 'exhumail';
const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

if (!existsSync('dist/index.html')) {
  throw new Error('dist/ is missing; run `npm run build` first');
}

const siteRoot = mkdtempSync(join(tmpdir(), 'exhumail-subpath-'));
cpSync('dist', join(siteRoot, MOUNT), { recursive: true });

const server = createServer((request, response) => {
  const { pathname } = new URL(request.url ?? '/', 'http://localhost');
  const relative = normalize(decodeURIComponent(pathname)).replace(
    /\/$/,
    '/index.html',
  );
  const file = join(siteRoot, relative);
  if (!file.startsWith(siteRoot) || !existsSync(file)) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, {
    'content-type': MIME_TYPES[extname(file)] ?? 'application/octet-stream',
  });
  response.end(readFileSync(file));
});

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
