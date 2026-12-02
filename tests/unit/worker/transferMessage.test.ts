import * as Comlink from 'comlink';
import { afterEach, describe, expect, it } from 'vitest';
import type { MessageView } from '../../../src/core/parse/readMessage';
import type { MessageOutcome } from '../../../src/worker/api';
import { transferMessage } from '../../../src/worker/transferMessage';

interface MessageService {
  getMessage(): Promise<MessageOutcome>;
}

function attachment(bytes: number[]): MessageView['attachments'][number] {
  return {
    filename: 'a.bin',
    mimeType: 'application/octet-stream',
    size: bytes.length,
    related: false,
    content: Uint8Array.from(bytes),
  };
}

function loaded(
  attachments: MessageView['attachments'],
  content: Uint8Array = Uint8Array.from([9, 9]),
): MessageOutcome {
  return {
    kind: 'loaded',
    message: { subject: 's', addresses: [], attachments },
    content,
    locations: [],
  };
}

describe('transferMessage', () => {
  const channels: MessageChannel[] = [];

  afterEach(() => {
    for (const { port1, port2 } of channels.splice(0)) {
      port1.close();
      port2.close();
    }
  });

  /** Serves `outcome` through Comlink over a real message channel, like the worker does. */
  function callThroughChannel(
    outcome: MessageOutcome,
  ): Promise<MessageOutcome> {
    const channel = new MessageChannel();
    channels.push(channel);
    const service: MessageService = {
      getMessage: () => Promise.resolve(transferMessage(outcome)),
    };
    Comlink.expose(service, channel.port1);
    return Comlink.wrap<MessageService>(channel.port2).getMessage();
  }

  it('moves the attachment buffers instead of copying them', async () => {
    const first = attachment([1, 2, 3]);
    const second = attachment([4, 5]);

    const received = await callThroughChannel(loaded([first, second]));

    expect(first.content.buffer.byteLength).toBe(0);
    expect(second.content.buffer.byteLength).toBe(0);
    expect(received.kind === 'loaded' && received.message.attachments).toEqual([
      expect.objectContaining({ content: Uint8Array.from([1, 2, 3]) }),
      expect.objectContaining({ content: Uint8Array.from([4, 5]) }),
    ]);
  });

  it('survives attachments that share a buffer', async () => {
    const shared = Uint8Array.from([1, 2, 3, 4]);
    const first = { ...attachment([]), content: shared.subarray(0, 2) };
    const second = { ...attachment([]), content: shared.subarray(2) };

    const received = await callThroughChannel(loaded([first, second]));

    expect(received.kind === 'loaded' && received.message.attachments).toEqual([
      expect.objectContaining({ content: Uint8Array.from([1, 2]) }),
      expect.objectContaining({ content: Uint8Array.from([3, 4]) }),
    ]);
  });

  it('moves the message content once when an attachment shares its buffer', async () => {
    const shared = Uint8Array.from([1, 2, 3, 4]);
    const content = shared.subarray(0, 3);
    const first = { ...attachment([]), content: shared.subarray(2) };

    const received = await callThroughChannel(loaded([first], content));

    expect(shared.buffer.byteLength).toBe(0);
    expect(received.kind === 'loaded' && received.content).toEqual(
      Uint8Array.from([1, 2, 3]),
    );
    expect(received.kind === 'loaded' && received.message.attachments).toEqual([
      expect.objectContaining({ content: Uint8Array.from([3, 4]) }),
    ]);
  });

  it('moves the content of a parse-failed message', async () => {
    const content = Uint8Array.from([5, 6, 7]);

    const received = await callThroughChannel({
      kind: 'parse-failed',
      reason: 'bad',
      content,
      locations: [],
    });

    expect(content.buffer.byteLength).toBe(0);
    expect(received.kind === 'parse-failed' && received.content).toEqual(
      Uint8Array.from([5, 6, 7]),
    );
  });

  it('passes an outcome without a message through', async () => {
    await expect(callThroughChannel({ kind: 'not-found' })).resolves.toEqual({
      kind: 'not-found',
    });
  });
});
