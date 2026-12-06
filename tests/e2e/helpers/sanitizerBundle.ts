import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const ENTRY = fileURLToPath(new URL('./sanitizerEntry.ts', import.meta.url));

let bundle: Promise<string> | undefined;

/** The app's sanitizer as one script, so a spec can run it in the engine under test. */
export function sanitizerBundle(): Promise<string> {
  bundle ??= buildBundle();
  return bundle;
}

async function buildBundle(): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      lib: { entry: ENTRY, formats: ['iife'], name: 'exhumailSanitizerBundle' },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap(
    (entry) => ('output' in entry ? entry.output : []),
  );
  const chunk = outputs.find((output) => output.type === 'chunk');
  if (!chunk) throw new Error('The sanitizer bundle has no chunk');
  return chunk.code;
}
