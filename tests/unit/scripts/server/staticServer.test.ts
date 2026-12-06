import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { get, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaticServer } from '../../../../scripts/server/staticServer';

interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

let base: string;
let siteRoot: string;

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'exhumail-static-server-'));
  siteRoot = join(base, 'site');
  mkdirSync(join(siteRoot, 'assets'), { recursive: true });
  writeFileSync(join(siteRoot, 'index.html'), '<p>index</p>');
  writeFileSync(join(siteRoot, 'app.js'), 'app();');
  writeFileSync(join(base, 'secret.txt'), 'secret');
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

async function close(server: Server): Promise<void> {
  await new Promise((resolve) => server.close(resolve));
}

// node:http sends the path as written, where fetch would resolve dot segments before sending.
function requestRaw(port: number, path: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    get({ host: '127.0.0.1', port, path }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => (body += chunk));
      response.on('end', () =>
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body,
        }),
      );
    }).on('error', reject);
  });
}

describe('createStaticServer mounted at /exhumail/', () => {
  let server: Server;
  let port: number;

  beforeAll(async () => {
    server = createStaticServer(siteRoot, '/exhumail/');
    port = await listen(server);
  });

  afterAll(() => close(server));

  it('serves index.html at the mount root', async () => {
    const reply = await requestRaw(port, '/exhumail/');
    expect(reply.status).toBe(200);
    expect(reply.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(reply.body).toBe('<p>index</p>');
  });

  it('serves a file under the mount with its type', async () => {
    const reply = await requestRaw(port, '/exhumail/app.js');
    expect(reply.status).toBe(200);
    expect(reply.headers['content-type']).toBe(
      'text/javascript; charset=utf-8',
    );
    expect(reply.body).toBe('app();');
  });

  it('redirects the mount without its trailing slash, as GitHub Pages does', async () => {
    const reply = await requestRaw(port, '/exhumail?archive=a');
    expect(reply.status).toBe(301);
    expect(reply.headers.location).toBe('/exhumail/?archive=a');
  });

  it('redirects to its own mount, never to a host in the request path', async () => {
    const reply = await requestRaw(port, '//evil.example/exhumail');
    expect(reply.status).toBe(301);
    expect(reply.headers.location).toBe('/exhumail/');
  });

  it.each([
    ['a file outside the mount', '/index.html'],
    ['a path that only starts with the mount name', '/exhumailx/index.html'],
    ['a missing file', '/exhumail/missing.js'],
    ['a directory', '/exhumail/assets'],
    ['a dot-dot segment', '/exhumail/../secret.txt'],
    ['an encoded dot-dot segment', '/exhumail/%2e%2e/secret.txt'],
    ['an upper-case encoded dot-dot segment', '/exhumail/%2E%2E/secret.txt'],
    ['a dot-dot with an encoded slash', '/exhumail/..%2fsecret.txt'],
    ['a fully encoded dot-dot and slash', '/exhumail/%2e%2e%2fsecret.txt'],
    ['a double-encoded dot-dot segment', '/exhumail/%252e%252e/secret.txt'],
    ['a null byte', '/exhumail/app.js%00'],
  ])('answers 404 for %s', async (_, path) => {
    const reply = await requestRaw(port, path);
    expect(reply.status).toBe(404);
    expect(reply.body).toBe('');
  });

  it('answers 400 for a path that is not valid percent-encoding', async () => {
    const reply = await requestRaw(port, '/exhumail/%E0%A4%A');
    expect(reply.status).toBe(400);
  });

  it('answers 400 for a request path that is not a URL, and keeps serving', async () => {
    const reply = await requestRaw(port, '//[');
    expect(reply.status).toBe(400);
    expect((await requestRaw(port, '/exhumail/app.js')).status).toBe(200);
  });
});

describe('createStaticServer mounted at a path without a trailing slash', () => {
  let server: Server;
  let port: number;

  beforeAll(async () => {
    server = createStaticServer(siteRoot, '/exhumail');
    port = await listen(server);
  });

  afterAll(() => close(server));

  it('redirects the mount to its trailing slash', async () => {
    const reply = await requestRaw(port, '/exhumail');
    expect(reply.status).toBe(301);
    expect(reply.headers.location).toBe('/exhumail/');
  });

  it('serves a file under the mount', async () => {
    const reply = await requestRaw(port, '/exhumail/app.js');
    expect(reply.status).toBe(200);
    expect(reply.body).toBe('app();');
  });

  it('answers 404 for a path that only starts with the mount name', async () => {
    const reply = await requestRaw(port, '/exhumailx/index.html');
    expect(reply.status).toBe(404);
  });
});

describe('createStaticServer with the default mount', () => {
  let server: Server;
  let port: number;

  beforeAll(async () => {
    server = createStaticServer(siteRoot);
    port = await listen(server);
  });

  afterAll(() => close(server));

  it('serves a file from the site root', async () => {
    const reply = await requestRaw(port, '/index.html');
    expect(reply.status).toBe(200);
    expect(reply.body).toBe('<p>index</p>');
  });

  it.each([
    ['a dot-dot segment above the site root', '/../secret.txt'],
    ['a directory', '/assets'],
  ])('answers 404 for %s', async (_, path) => {
    const reply = await requestRaw(port, path);
    expect(reply.status).toBe(404);
  });
});
