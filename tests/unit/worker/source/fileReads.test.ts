import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  relayBlobReads,
  workerReadsBlobs,
} from '../../../../src/worker/source/fileReads';
import { saveBlobReads } from '../../helpers/blobReads';

class UnreadableBlob extends Blob {
  override arrayBuffer(): Promise<ArrayBuffer> {
    return Promise.reject(new DOMException('x', 'NotReadableError'));
  }
}

describe('workerReadsBlobs', () => {
  it('reads a Blob in this worker', async () => {
    expect(await workerReadsBlobs(new Blob(['x']))).toBe(true);
  });

  it('cannot read a Blob that rejects', async () => {
    expect(await workerReadsBlobs(new UnreadableBlob(['x']))).toBe(false);
  });
});

// The FileReader and FileReaderSync guards run in a real worker in tests/e2e/singleFileApp.spec.ts.
describe('relayBlobReads', () => {
  const NativeResponse = Response;
  let restore: () => void;
  beforeEach(() => {
    restore = saveBlobReads();
  });
  afterEach(() => restore());

  const bugLink = /bugs\.webkit\.org\/show_bug\.cgi\?id=258443/;
  const relay = () => relayBlobReads(() => Promise.resolve(new ArrayBuffer(0)));

  it('sends arrayBuffer and bytes of any Blob through the reader', async () => {
    const reads: Blob[] = [];
    relayBlobReads((blob) => {
      reads.push(blob);
      return Promise.resolve(new Uint8Array([1, 2, 3]).buffer);
    });
    const blob = new Blob(['abc']);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(await blob.bytes()).toEqual(new Uint8Array([1, 2, 3]));
    expect(reads).toEqual([blob, blob]);
  });

  it('refuses every other way to read a Blob and names the bug', () => {
    relay();
    const blob = new Blob(['abc']);
    expect(() => blob.text()).toThrow(bugLink);
    expect(() => blob.stream()).toThrow(bugLink);
    expect(() => new Response(blob)).toThrow(bugLink);
    expect(
      () => new Request('http://example.com/', { method: 'POST', body: blob }),
    ).toThrow(bugLink);
    expect(() =>
      fetch('http://example.com/', { method: 'POST', body: blob }),
    ).toThrow(bugLink);
    expect(() => fetch(URL.createObjectURL(blob))).toThrow(bugLink);
  });

  it('keeps Response and Request working for other bodies', async () => {
    relay();
    const response = new Response('abc');
    expect(response).toBeInstanceOf(NativeResponse);
    expect(await response.text()).toBe('abc');
    const request = new Request('http://example.com/', {
      method: 'POST',
      body: 'x',
    });
    expect(await request.text()).toBe('x');
  });

  it('reads Blobs as usual until relaying starts', async () => {
    const blob = new Blob(['abc']);
    expect(await blob.text()).toBe('abc');
    expect(await blob.bytes()).toEqual(new Uint8Array([97, 98, 99]));
    expect(await new Response(blob).text()).toBe('abc');
    expect(await blob.stream().getReader().read()).toBeTruthy();
  });
});
