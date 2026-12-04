import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

// A context made after this flag gets V8's `gc`, so a test can show what the code under test lets go of.
setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;
// Contexts made later, such as another test file's, stay without `gc`.
setFlagsFromString('--no-expose-gc');

/** Lets pending callbacks run first, since they may still hold what they were handed. */
export async function collectGarbage(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  gc();
}
