import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createStaticServer } from './server/staticServer.ts';

const PORT = 8086;
const MOUNT = '/exhumail/';

if (!existsSync('dist/index.html')) {
  throw new Error('dist/ is missing; run `npm run build` first');
}

const server = createStaticServer(resolve('dist'), MOUNT);

server.listen(PORT, () => {
  console.log(`serving dist/ at http://localhost:${PORT}${MOUNT}`);
});
