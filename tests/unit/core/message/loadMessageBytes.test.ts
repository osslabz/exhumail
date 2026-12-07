import { describe, expect, it } from 'vitest';
import type { MailboxFormat } from '../../../../src/core/archive/model';
import {
  loadMessageBytes,
  type OpenMailboxFile,
} from '../../../../src/core/message/loadMessageBytes';
import type {
  StoredLocation,
  StoredMessageLocations,
} from '../../../../src/core/message/messageLocations';
import { contentHash } from '../../../../src/core/parse/contentHash';
import { messageContent } from '../../../../src/core/parse/messageContent';
import type { ByteSource } from '../../../../src/core/source/sourceTree';
import { utf8 } from '../../../../scripts/fixtures/mboxCases';
import { sha256 } from '../../helpers/sha256';

const MESSAGE = 'Subject: a\n\n>From x\nbody\n';

function locationOf(
  path: string,
  raw: Uint8Array,
  format: MailboxFormat = 'mbox',
  offset = 0,
): StoredLocation {
  return {
    id: 1,
    path,
    format,
    folderPath: path,
    offset,
    length: raw.length,
    flags: 0,
    listed: true,
  };
}

async function storedOf(
  locations: StoredLocation[],
  content: Uint8Array,
): Promise<StoredMessageLocations> {
  return {
    contentHash: await contentHash(content, sha256),
    date: null,
    locations,
  };
}

function opening(files: Record<string, ByteSource>): OpenMailboxFile {
  return (path) => Promise.resolve(files[path]);
}

const failingSource: ByteSource = {
  size: 1000,
  slice: () => failingSource,
  arrayBuffer: () => Promise.reject(new Error('disk error')),
};

describe('loadMessageBytes', () => {
  const raw = utf8(MESSAGE);
  const content = messageContent(raw, 'mbox');

  it('reads the first location', async () => {
    const prefix = utf8('xxxx');
    const file = new Blob([prefix, raw]);
    const first = locationOf('a.mbox', raw, 'mbox', prefix.length);
    const stored = await storedOf([first, locationOf('b.mbox', raw)], content);

    const loaded = await loadMessageBytes(
      stored,
      opening({ 'a.mbox': file, 'b.mbox': new Blob([raw]) }),
      sha256,
    );

    expect(loaded).toEqual({
      kind: 'loaded',
      raw,
      bytes: content,
      location: first,
    });
  });

  it('unescapes mbox bytes and keeps tbb bytes', async () => {
    const mboxLoaded = await loadMessageBytes(
      await storedOf([locationOf('a.mbox', raw)], content),
      opening({ 'a.mbox': new Blob([raw]) }),
      sha256,
    );
    expect(mboxLoaded).toMatchObject({ kind: 'loaded', raw });
    if (mboxLoaded.kind === 'loaded') {
      expect(new TextDecoder().decode(mboxLoaded.bytes)).toBe(
        'Subject: a\n\nFrom x\nbody\n',
      );
    }

    const tbbLoaded = await loadMessageBytes(
      await storedOf([locationOf('a.tbb', raw, 'tbb')], raw),
      opening({ 'a.tbb': new Blob([raw]) }),
      sha256,
    );
    expect(tbbLoaded).toMatchObject({ kind: 'loaded', raw, bytes: raw });
  });

  it('falls back when a file is missing', async () => {
    const second = locationOf('b.mbox', raw);
    const stored = await storedOf([locationOf('a.mbox', raw), second], content);

    const loaded = await loadMessageBytes(
      stored,
      opening({ 'b.mbox': new Blob([raw]) }),
      sha256,
    );

    expect(loaded).toMatchObject({ kind: 'loaded', location: second });
  });

  it('falls back when a read fails', async () => {
    const second = locationOf('b.mbox', raw);
    const stored = await storedOf([locationOf('a.mbox', raw), second], content);

    const loaded = await loadMessageBytes(
      stored,
      opening({ 'a.mbox': failingSource, 'b.mbox': new Blob([raw]) }),
      sha256,
    );

    expect(loaded).toMatchObject({ kind: 'loaded', location: second });
  });

  it.each(['NotReadableError', 'NotFoundError'])(
    'treats a read the browser refuses with %s as a changed file',
    async (errorName) => {
      const stored = await storedOf([locationOf('a.mbox', raw)], content);
      const changedFile: ByteSource = {
        size: 1000,
        slice: () => changedFile,
        arrayBuffer: () =>
          Promise.reject(new DOMException('changed', errorName)),
      };

      const loaded = await loadMessageBytes(
        stored,
        opening({ 'a.mbox': changedFile }),
        sha256,
      );

      expect(loaded).toEqual({ kind: 'stale' });
    },
  );

  it('skips a location past the end of the file', async () => {
    const stored = await storedOf([locationOf('a.mbox', raw)], content);

    const loaded = await loadMessageBytes(
      stored,
      opening({ 'a.mbox': new Blob([raw.subarray(0, 5)]) }),
      sha256,
    );

    expect(loaded).toEqual({ kind: 'stale' });
  });

  it('skips a location whose bytes no longer match the hash', async () => {
    const stored = await storedOf([locationOf('a.mbox', raw)], content);
    const other = utf8(MESSAGE.replace('body', 'ydob'));

    const loaded = await loadMessageBytes(
      stored,
      opening({ 'a.mbox': new Blob([other]) }),
      sha256,
    );

    expect(loaded).toEqual({ kind: 'stale' });
  });

  it('reports files-unavailable without any open file', async () => {
    const stored = await storedOf(
      [locationOf('a.mbox', raw), locationOf('b.mbox', raw)],
      content,
    );

    expect(await loadMessageBytes(stored, opening({}), sha256)).toEqual({
      kind: 'files-unavailable',
    });
  });

  it('prefers a read failure over stale and unavailable', async () => {
    const stored = await storedOf(
      [
        locationOf('a.mbox', raw),
        locationOf('b.mbox', raw),
        locationOf('c.mbox', raw),
      ],
      content,
    );

    const loaded = await loadMessageBytes(
      stored,
      opening({
        'a.mbox': failingSource,
        'b.mbox': new Blob([raw.subarray(0, 5)]),
      }),
      sha256,
    );

    expect(loaded).toEqual({
      kind: 'unreadable',
      reason: 'disk error',
    });
  });
});
