export type ReadBlob = (blob: Blob) => Promise<ArrayBuffer>;

export type FileReadMode = 'worker' | 'main-thread';

const WEBKIT_BUG = 'https://bugs.webkit.org/show_bug.cgi?id=258443';

/** False when reading the sample in this worker rejects. */
export async function workerReadsBlobs(sample: Blob): Promise<boolean> {
  try {
    await sample.arrayBuffer();
    return true;
  } catch {
    return false;
  }
}

function unsupported(api: string): never {
  throw new Error(
    `${api} cannot read a Blob in this worker, use arrayBuffer(): ${WEBKIT_BUG}`,
  );
}

const isBlobUrl = (value: unknown) =>
  (typeof value === 'string' || value instanceof URL) &&
  String(value).startsWith('blob:');

/** Replaces `owner[method]` with a version that throws when `refuses` says so and otherwise calls the original. */
function refuse(
  owner: object | undefined,
  method: string,
  label: string,
  refuses: (...args: unknown[]) => boolean,
): void {
  if (!owner || typeof Reflect.get(owner, method) !== 'function') return;
  const original = Reflect.get(owner, method) as (
    ...args: unknown[]
  ) => unknown;
  Reflect.set(owner, method, function (this: unknown, ...args: unknown[]) {
    if (refuses(...args)) unsupported(label);
    return Reflect.apply(original, this, args);
  });
}

const prototypeOf = (name: string): object | undefined => {
  const constructor: unknown = Reflect.get(globalThis, name);
  return typeof constructor === 'function'
    ? (Reflect.get(constructor, 'prototype') as object)
    : undefined;
};

const always = () => true;
const bodyOf = (init: unknown): unknown =>
  typeof init === 'object' && init !== null
    ? (Reflect.get(init, 'body') as unknown)
    : undefined;
const initBodyIsBlob = (_input: unknown, init: unknown) =>
  bodyOf(init) instanceof Blob;

/** Keeps the native prototype, so `instanceof` still holds for the responses `fetch` returns. */
function refuseBlobBody(name: 'Response' | 'Request'): void {
  const Native = Reflect.get(globalThis, name) as new (
    ...args: unknown[]
  ) => object;
  Reflect.set(
    globalThis,
    name,
    new Proxy(Native, {
      construct(target, args: unknown[], newTarget) {
        const body = name === 'Response' ? args[0] : bodyOf(args[1]);
        if (body instanceof Blob) unsupported(`new ${name}(blob)`);
        return Reflect.construct(target, args, newTarget) as object;
      },
    }),
  );
}

/** Makes `Blob.prototype.arrayBuffer` and `bytes` the only Blob reads in the worker and sends them to `readBlob`; every other API that consumes a Blob throws. */
// WebKit rejects every Blob read in an opaque-origin worker: https://bugs.webkit.org/show_bug.cgi?id=258443
export function relayBlobReads(readBlob: ReadBlob): void {
  Blob.prototype.arrayBuffer = function (this: Blob) {
    return readBlob(this);
  };
  Blob.prototype.bytes = async function (this: Blob) {
    return new Uint8Array(await readBlob(this));
  };
  refuse(Blob.prototype, 'stream', 'Blob.stream()', always);
  refuse(Blob.prototype, 'text', 'Blob.text()', always);
  for (const name of ['FileReader', 'FileReaderSync']) {
    for (const method of [
      'readAsArrayBuffer',
      'readAsBinaryString',
      'readAsDataURL',
      'readAsText',
    ]) {
      refuse(prototypeOf(name), method, `${name}.${method}()`, always);
    }
  }
  refuseBlobBody('Response');
  refuseBlobBody('Request');
  refuse(
    globalThis,
    'fetch',
    'fetch(blob)',
    (input, init) => isBlobUrl(input) || initBodyIsBlob(input, init),
  );
}
