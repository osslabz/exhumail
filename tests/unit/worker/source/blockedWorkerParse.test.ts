import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseMessage } from '../../../../src/core/parse/parseMessage';
import { relayBlobReads } from '../../../../src/worker/source/fileReads';
import { saveBlobReads } from '../../helpers/blobReads';
import { corpusMessage } from '../../helpers/corpusMessage';

const readBlobs: (this: Blob) => Promise<ArrayBuffer> = Reflect.get(
  Blob.prototype,
  'arrayBuffer',
);

const blocked = () =>
  Promise.reject(new DOMException('blocked', 'NotReadableError'));

const withAttachment = corpusMessage({
  from: 'a@example.com',
  to: ['b@example.org'],
  subject: 'Report',
  body: 'See the attachment',
  attachment: { filename: 'r.txt', mime: 'text/plain', base64: 'aGVsbG8=' },
});

// Stands in for a WebKit worker, where every Blob read rejects.
describe('parsing in a worker that cannot read Blobs', () => {
  let restore: () => void;
  beforeEach(() => {
    restore = saveBlobReads();
  });
  afterEach(() => restore());

  it('fails without the relay', async () => {
    Blob.prototype.arrayBuffer = blocked;
    await expect(parseMessage(withAttachment)).rejects.toThrow();
  });

  it('parses a message with an attachment through the relay', async () => {
    Blob.prototype.arrayBuffer = blocked;
    let relayed = 0;
    relayBlobReads((blob) => {
      relayed += 1;
      return readBlobs.call(blob);
    });
    const parsed = await parseMessage(withAttachment);
    expect(parsed.bodyText).toContain('See the attachment');
    expect(relayed).toBeGreaterThan(0);
  });
});
