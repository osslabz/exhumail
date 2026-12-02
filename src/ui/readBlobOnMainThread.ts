import * as Comlink from 'comlink';

/** Resolves with the bytes marked for transfer, so the buffer moves to the worker uncopied. */
export async function readBlobOnMainThread(blob: Blob): Promise<ArrayBuffer> {
  const buffer = await blob.arrayBuffer();
  return Comlink.transfer(buffer, [buffer]);
}
