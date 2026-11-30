import * as Comlink from 'comlink';
import type { MessageOutcome } from './api';

/** Moves the attachment bytes to the UI instead of copying them, which matters for multi-MB messages. */
export function transferMessage(outcome: MessageOutcome): MessageOutcome {
  if (outcome.kind !== 'loaded') return outcome;
  const buffers = new Set(
    outcome.message.attachments.map(({ content }) => content.buffer),
  );
  return Comlink.transfer(outcome, [...buffers]);
}
