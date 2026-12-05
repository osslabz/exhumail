import { describe, expect, it } from 'vitest';
import { describeError } from '../../../../src/core/errors.ts';
import { elementAt } from '../../../../src/core/indexedAccess.ts';
import type { ViewAttachment } from '../../../../src/core/parse/readMessage.ts';
import {
  type ObjectUrls,
  ReaderModel,
  type ReaderWorker,
} from '../../../../src/ui/reader/readerModel.ts';
import { emlFilename } from '../../../../src/ui/reader/safeFilename.ts';
import type {
  MessageOutcome,
  RawMessageOutcome,
} from '../../../../src/worker/api.ts';
import { defined } from '../../helpers/defined.ts';
import { REFUSAL } from '../../helpers/refusedReadError.ts';

function part(overrides: Partial<ViewAttachment>): ViewAttachment {
  return {
    filename: null,
    mimeType: 'application/pdf',
    size: 3,
    related: false,
    content: Uint8Array.from([1, 2, 3]),
    ...overrides,
  };
}

const LOADED: MessageOutcome = {
  kind: 'loaded',
  message: {
    subject: 'Hello',
    addresses: [],
    attachments: [part({ filename: 'a.pdf' })],
    text: 'hi',
  },
  content: Uint8Array.of(1, 2, 3),
  locations: [],
};

const NOT_FOUND: MessageOutcome = { kind: 'not-found' };

const SOURCE: RawMessageOutcome = {
  kind: 'loaded',
  text: 'Subject: Hello',
  size: 14,
  truncated: false,
};

const RELOADED_SOURCE: RawMessageOutcome = { ...SOURCE, text: 'Subject: Hi' };

interface PendingCall<T> {
  archiveId: string;
  id: number;
  resolve(value: T): void;
  reject(error: unknown): void;
}

/** Worker whose calls the test settles by hand. */
function deferredWorker() {
  const messages: PendingCall<MessageOutcome>[] = [];
  const sources: PendingCall<RawMessageOutcome>[] = [];
  const worker: ReaderWorker = {
    getMessage: (archiveId, id) =>
      new Promise((resolve, reject) =>
        messages.push({ archiveId, id, resolve, reject }),
      ),
    getRawMessage: (archiveId, id) =>
      new Promise((resolve, reject) =>
        sources.push({ archiveId, id, resolve, reject }),
      ),
  };
  return { worker, messages, sources };
}

/** Hands out `blob:1`, `blob:2`, … and keeps the unrevoked ones in `live`. */
function fakeUrls() {
  const blobs = new Map<string, Blob>();
  const live = new Set<string>();
  const urls: ObjectUrls = {
    create: (blob) => {
      const url = `blob:${blobs.size + 1}`;
      blobs.set(url, blob);
      live.add(url);
      return url;
    },
    revoke: (url) => live.delete(url),
  };
  return { urls, blobs, live };
}

function readerWithFakes() {
  const { worker, messages, sources } = deferredWorker();
  const { urls, blobs, live } = fakeUrls();
  return {
    model: new ReaderModel(worker, 'mail', urls),
    messages,
    sources,
    blobs,
    live,
  };
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

const linksOf = (model: ReaderModel) => [
  ...model.state.attachments.map(({ url }) => url),
  ...(model.state.eml ? [model.state.eml.url] : []),
];

describe('ReaderModel', () => {
  it('starts with no message', () => {
    expect(
      new ReaderModel(deferredWorker().worker, 'mail', fakeUrls().urls).state,
    ).toEqual({
      messageId: null,
      outcome: undefined,
      showSource: false,
      raw: undefined,
      remoteImagesAllowed: false,
      attachments: [],
      eml: null,
    });
  });

  it('loads the shown message', async () => {
    const { model, messages } = readerWithFakes();
    model.show(7);
    expect(model.state).toMatchObject({ messageId: 7, outcome: undefined });
    expect(messages.map(({ id }) => id)).toEqual([7]);
    elementAt(messages, 0).resolve(LOADED);
    await settle();
    expect(model.state.outcome).toBe(LOADED);
  });

  it('tells its listeners when the state changes', async () => {
    const { model, messages } = readerWithFakes();
    const seen: (MessageOutcome | undefined)[] = [];
    model.subscribe(() => seen.push(model.state.outcome));
    model.show(7);
    elementAt(messages, 0).resolve(LOADED);
    await settle();
    expect(seen.at(-1)).toBe(LOADED);
  });

  it('asks for the message and source of its archive', async () => {
    const { model, messages, sources } = readerWithFakes();
    model.show(7);
    elementAt(messages, 0).resolve(LOADED);
    await settle();

    model.toggleSource();

    expect(messages.map(({ archiveId, id }) => [archiveId, id])).toEqual([
      ['mail', 7],
    ]);
    expect(sources.map(({ archiveId, id }) => [archiveId, id])).toEqual([
      ['mail', 7],
    ]);
  });

  it('drops a message that answers after another was shown', async () => {
    const { model, messages } = readerWithFakes();
    model.show(1);
    model.show(2);
    elementAt(messages, 0).resolve(LOADED);
    await settle();
    expect(model.state).toMatchObject({ messageId: 2, outcome: undefined });
    elementAt(messages, 1).resolve(NOT_FOUND);
    await settle();
    expect(model.state.outcome).toBe(NOT_FOUND);
  });

  it('shows a failed load as unreadable', async () => {
    const { model, messages } = readerWithFakes();
    model.show(7);
    const error = new Error('gone');
    elementAt(messages, 0).reject(error);
    await settle();
    expect(model.state.outcome).toEqual({
      kind: 'unreadable',
      reason: describeError(error),
      locations: [],
    });
  });

  it('changes nothing when the shown message is shown again', () => {
    const { model, messages } = readerWithFakes();
    model.show(7);
    model.toggleSource();
    model.show(7);
    expect(messages).toHaveLength(1);
    expect(model.state.showSource).toBe(true);
  });

  it('starts each message without source view or remote images', async () => {
    const { model, messages, sources } = readerWithFakes();
    model.show(7);
    elementAt(messages, 0).resolve(LOADED);
    model.toggleSource();
    elementAt(sources, 0).resolve(SOURCE);
    model.allowRemoteImages();
    await settle();
    expect(model.state).toMatchObject({
      showSource: true,
      raw: SOURCE,
      remoteImagesAllowed: true,
    });
    model.show(8);
    expect(model.state).toMatchObject({
      showSource: false,
      raw: undefined,
      remoteImagesAllowed: false,
    });
  });

  it('clears the reader for no message', async () => {
    const { model, messages, live } = readerWithFakes();
    model.show(7);
    elementAt(messages, 0).resolve(LOADED);
    await settle();
    model.show(null);
    expect(model.state).toMatchObject({ messageId: null, outcome: undefined });
    expect(messages).toHaveLength(1);
    expect(live.size).toBe(0);
  });

  it('keeps the message on screen while it reloads', async () => {
    const { model, messages } = readerWithFakes();
    model.show(7);
    elementAt(messages, 0).resolve(LOADED);
    await settle();
    model.reload();
    expect(messages.map(({ id }) => id)).toEqual([7, 7]);
    expect(model.state.outcome).toBe(LOADED);
    elementAt(messages, 1).resolve(NOT_FOUND);
    await settle();
    expect(model.state.outcome).toBe(NOT_FOUND);
  });

  it('does nothing on reload without a message', () => {
    const { model, messages, sources } = readerWithFakes();
    const before = model.state;
    model.reload();
    expect(messages).toHaveLength(0);
    expect(sources).toHaveLength(0);
    expect(model.state).toEqual(before);
  });

  it('drops a reload of a message that is no longer shown', async () => {
    const { model, messages } = readerWithFakes();
    model.show(1);
    elementAt(messages, 0).resolve(LOADED);
    await settle();
    model.reload();
    model.show(2);
    elementAt(messages, 1).resolve(LOADED); // the reload of 1
    await settle();
    expect(model.state).toMatchObject({ messageId: 2, outcome: undefined });
  });

  it('loads the source once when it is first shown', async () => {
    const { model, messages, sources } = readerWithFakes();
    model.show(7);
    elementAt(messages, 0).resolve(LOADED);
    await settle();
    model.toggleSource();
    expect(sources.map(({ id }) => id)).toEqual([7]);
    expect(model.state.raw).toBeUndefined();
    elementAt(sources, 0).resolve(SOURCE);
    await settle();
    expect(model.state.raw).toBe(SOURCE);
    model.toggleSource();
    model.toggleSource();
    expect(sources).toHaveLength(1);
    expect(model.state).toMatchObject({ showSource: true, raw: SOURCE });
  });

  it('asks for the source again when it was hidden before it answered', async () => {
    const { model, sources } = readerWithFakes();
    model.show(7);
    model.toggleSource();
    model.toggleSource();
    elementAt(sources, 0).resolve(SOURCE);
    await settle();
    expect(model.state.raw).toBeUndefined();
    model.toggleSource();
    expect(sources.map(({ id }) => id)).toEqual([7, 7]);
  });

  it('loads the source again when the message reloads while it is shown', async () => {
    const { model, messages, sources } = readerWithFakes();
    model.show(7);
    elementAt(messages, 0).resolve(LOADED);
    model.toggleSource();
    elementAt(sources, 0).resolve(SOURCE);
    await settle();
    model.reload();
    expect(model.state.raw).toBeUndefined();
    expect(sources.map(({ id }) => id)).toEqual([7, 7]);
    elementAt(sources, 1).resolve(RELOADED_SOURCE);
    await settle();
    expect(model.state.raw).toBe(RELOADED_SOURCE);
  });

  it('keeps the source closed on reload when it was not shown', async () => {
    const { model, messages, sources } = readerWithFakes();
    model.show(7);
    elementAt(messages, 0).resolve(LOADED);
    await settle();
    model.reload();
    expect(sources).toHaveLength(0);
    expect(model.state.showSource).toBe(false);
  });

  it('drops a source that answers after the message changed', async () => {
    const { model, sources } = readerWithFakes();
    model.show(7);
    model.toggleSource();
    model.show(8);
    elementAt(sources, 0).resolve(SOURCE);
    await settle();
    expect(model.state).toMatchObject({ raw: undefined, showSource: false });
  });

  it('shows a failed source load as unreadable', async () => {
    const { model, sources } = readerWithFakes();
    model.show(7);
    model.toggleSource();
    const error = new Error('gone');
    elementAt(sources, 0).reject(error);
    await settle();
    expect(model.state.raw).toEqual({
      kind: 'unreadable',
      reason: describeError(error),
    });
  });

  it('asks for no source without a message', () => {
    const { model, sources } = readerWithFakes();
    model.toggleSource();
    expect(sources).toHaveLength(0);
  });

  it('links each listed attachment', async () => {
    const { model, messages, blobs } = readerWithFakes();
    model.show(7);
    elementAt(messages, 0).resolve(LOADED);
    await settle();
    expect(model.state.attachments).toEqual([
      { filename: 'a.pdf', size: 3, url: 'blob:1' },
    ]);
    const attachmentBlob = defined(blobs.get('blob:1'), 'a blob at blob:1');
    expect(new Uint8Array(await attachmentBlob.arrayBuffer())).toEqual(
      Uint8Array.of(1, 2, 3),
    );

    model.show(8);
    elementAt(messages, 1).resolve({
      ...LOADED,
      message: {
        subject: 'Html',
        addresses: [],
        attachments: [
          part({ filename: 'logo.png', related: true }),
          part({ filename: 'b.pdf' }),
        ],
        html: '<p>x</p>',
      },
    });
    await settle();
    expect(model.state.attachments.map(({ filename }) => filename)).toEqual([
      'b.pdf',
    ]);
  });

  it('links the stored message as .eml when it loaded or failed to parse', async () => {
    const { model, messages, blobs } = readerWithFakes();
    model.show(7);
    elementAt(messages, 0).resolve(LOADED);
    await settle();
    const eml = model.state.eml;
    expect(eml).toEqual({ filename: emlFilename('Hello'), url: 'blob:2' });
    const blob = defined(
      blobs.get(defined(eml, 'an eml link').url),
      'the blob of the eml link',
    );
    expect(blob.type).toBe('message/rfc822');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(
      Uint8Array.of(1, 2, 3),
    );

    model.show(8);
    elementAt(messages, 1).resolve({
      kind: 'parse-failed',
      reason: 'broken',
      content: Uint8Array.of(4),
      locations: [],
    });
    await settle();
    expect(model.state.eml?.filename).toBe(emlFilename(''));

    model.show(9);
    elementAt(messages, 2).resolve({ kind: 'stale', locations: [] });
    await settle();
    expect(model.state.eml).toBeNull();
  });

  it('revokes the links of a message that is replaced', async () => {
    const { model, messages, live } = readerWithFakes();
    model.show(7);
    elementAt(messages, 0).resolve(LOADED);
    await settle();
    const first = linksOf(model);
    expect(first).toHaveLength(2);
    model.show(8);
    expect(first.filter((url) => live.has(url))).toEqual([]);

    elementAt(messages, 1).resolve(LOADED);
    await settle();
    const second = linksOf(model);
    model.reload();
    elementAt(messages, 2).resolve(LOADED);
    await settle();
    expect(second.filter((url) => live.has(url))).toEqual([]);
    expect([...live]).toEqual(linksOf(model));
  });

  it('revokes every link and ignores answers after dispose', async () => {
    const { model, messages, sources, live } = readerWithFakes();
    model.show(1);
    elementAt(messages, 0).resolve(LOADED);
    await settle();
    model.show(2);
    model.toggleSource();
    model.dispose();
    elementAt(messages, 1).resolve(LOADED);
    // Once another archive is open, the worker refuses the source still in flight.
    elementAt(sources, 0).reject(REFUSAL);
    await settle();
    expect(live.size).toBe(0);
    expect(model.state.messageId).toBe(2);
    expect(model.state.outcome).toBeUndefined();
    expect(model.state.raw).toBeUndefined();
  });

  it('revokes the links of the shown message on dispose', async () => {
    const { model, messages, sources, live } = readerWithFakes();
    model.show(1);
    elementAt(messages, 0).resolve(LOADED);
    model.toggleSource();
    await settle();
    expect(live.size).toBe(2);
    model.dispose();
    elementAt(sources, 0).resolve(SOURCE);
    await settle();
    expect(live.size).toBe(0);
    expect(model.state.raw).toBeUndefined();
  });
});
