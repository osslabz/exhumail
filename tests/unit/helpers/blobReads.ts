const BLOB_METHODS = ['arrayBuffer', 'bytes', 'stream', 'text'];
const GLOBALS = ['Response', 'Request', 'fetch'];

/** Takes the Blob reads `relayBlobReads` replaces; call the result to put them back. */
export function saveBlobReads(): () => void {
  const methods = BLOB_METHODS.map(
    (name) => [name, Reflect.get(Blob.prototype, name)] as const,
  );
  const globals = GLOBALS.map(
    (name) => [name, Reflect.get(globalThis, name)] as const,
  );
  return () => {
    for (const [name, value] of methods)
      Reflect.set(Blob.prototype, name, value);
    for (const [name, value] of globals) Reflect.set(globalThis, name, value);
  };
}
