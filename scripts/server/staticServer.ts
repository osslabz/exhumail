import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize } from 'node:path';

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

interface RequestPath {
  path: string;
  search: string;
}

/** The decoded path and the query of a request, or null when either does not parse. */
function parseRequestPath(url: string): RequestPath | null {
  try {
    const { pathname, search } = new URL(url, 'http://localhost');
    return { path: decodeURIComponent(pathname), search };
  } catch {
    return null;
  }
}

/** Serves siteRoot at mountPath, reading each file per request so a caller can swap one between requests. */
export function createStaticServer(siteRoot: string, mountPath = '/'): Server {
  const mountWithoutSlash = mountPath.replace(/\/$/, '');
  const mountPrefix = `${mountWithoutSlash}/`;
  return createServer((request, response) => {
    const requested = parseRequestPath(request.url ?? '/');
    if (requested === null) {
      response.writeHead(400).end();
      return;
    }
    // Normalizing before the mount check resolves dot segments, so no path can climb out of the mount.
    const path = normalize(requested.path);
    if (mountWithoutSlash !== '' && path === mountWithoutSlash) {
      response
        .writeHead(301, { location: `${mountPrefix}${requested.search}` })
        .end();
      return;
    }
    if (!path.startsWith(mountPrefix)) {
      response.writeHead(404).end();
      return;
    }
    const relative = path
      .slice(mountWithoutSlash.length)
      .replace(/\/$/, '/index.html');
    const file = join(siteRoot, relative);
    if (
      !file.startsWith(siteRoot) ||
      !existsSync(file) ||
      !statSync(file).isFile()
    ) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'content-type': MIME_TYPES[extname(file)] ?? 'application/octet-stream',
    });
    response.end(readFileSync(file));
  });
}
