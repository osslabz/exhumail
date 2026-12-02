import * as Comlink from 'comlink';
import type { MessageOutcome } from './api';

/** Moves the message and attachment bytes to the UI instead of copying them, which matters for multi-MB messages. */
export function transferMessage(outcome: MessageOutcome): MessageOutcome {
  if (outcome.kind !== 'loaded' && outcome.kind !== 'parse-failed') {
    return outcome;
  }
  const buffers = new Set([outcome.content.buffer]);
  if (outcome.kind === 'loaded') {
    for (const { content } of outcome.message.attachments) {
      buffers.add(content.buffer);
    }
  }
  return Comlink.transfer(outcome, [...buffers]);
}
