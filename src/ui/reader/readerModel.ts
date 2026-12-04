import { describeError } from '../../core/errors';
import type {
  AppWorkerApi,
  MessageOutcome,
  RawMessageOutcome,
} from '../../worker/api';
import { StateStore, type StateSource } from '../stateStore';
import { attachmentDownloads } from './attachmentDownloads';
import { emlFilename } from './safeFilename';

export type ReaderWorker = Pick<AppWorkerApi, 'getMessage' | 'getRawMessage'>;

export interface ObjectUrls {
  create(blob: Blob): string;
  revoke(url: string): void;
}

export interface DownloadLink {
  filename: string;
  url: string;
}

export interface AttachmentLink extends DownloadLink {
  size: number;
}

export interface ReaderState {
  /** The message the reader shows; null for none. */
  readonly messageId: number | null;
  /** Undefined while the shown message loads. */
  readonly outcome: MessageOutcome | undefined;
  readonly showSource: boolean;
  /** Undefined until the source is asked for and while it loads. */
  readonly raw: RawMessageOutcome | undefined;
  readonly remoteImagesAllowed: boolean;
  readonly attachments: readonly AttachmentLink[];
  readonly eml: DownloadLink | null;
}

export type ReaderControls = Pick<
  ReaderModel,
  'toggleSource' | 'allowRemoteImages'
>;

const BROWSER_URLS: ObjectUrls = {
  create: (blob) => URL.createObjectURL(blob),
  revoke: (url) => URL.revokeObjectURL(url),
};

const NO_MESSAGE: ReaderState = {
  messageId: null,
  outcome: undefined,
  showSource: false,
  raw: undefined,
  remoteImagesAllowed: false,
  attachments: [],
  eml: null,
};

export class ReaderModel implements StateSource<ReaderState> {
  private readonly store = new StateStore<ReaderState>(NO_MESSAGE);
  private messageRequest = 0;
  private sourceRequest = 0;

  constructor(
    private readonly worker: ReaderWorker,
    private readonly archiveId: string,
    private readonly urls: ObjectUrls = BROWSER_URLS,
  ) {}

  get state(): ReaderState {
    return this.store.state;
  }

  subscribe(listener: () => void): () => void {
    return this.store.subscribe(listener);
  }

  /** Shows a message from a clean slate: no source view, no remote images. The same id again changes nothing. */
  show(messageId: number | null): void {
    if (messageId === this.state.messageId) return;
    this.replaceOutcome(undefined, {
      messageId,
      showSource: false,
      raw: undefined,
      remoteImagesAllowed: false,
    });
    this.loadMessage();
    this.loadSourceIfShown();
  }

  /** Reads the shown message again after an index run, keeping it on screen meanwhile; reloads the source if it is shown. */
  reload(): void {
    if (this.state.messageId === null) return;
    this.store.update({ raw: undefined });
    this.loadMessage();
    this.loadSourceIfShown();
  }

  toggleSource(): void {
    this.store.update({ showSource: !this.state.showSource });
    this.loadSourceIfShown();
  }

  allowRemoteImages(): void {
    this.store.update({ remoteImagesAllowed: true });
  }

  /** Revokes every link; answers that arrive later change nothing. */
  dispose(): void {
    this.messageRequest += 1;
    this.sourceRequest += 1;
    this.revokeLinks();
  }

  private loadMessage(): void {
    const request = ++this.messageRequest;
    const { messageId } = this.state;
    if (messageId === null) return;
    const current = () => request === this.messageRequest;
    void this.worker.getMessage(this.archiveId, messageId).then(
      (outcome) => {
        if (current()) this.replaceOutcome(outcome);
      },
      (error: unknown) => {
        if (current()) {
          this.replaceOutcome({
            kind: 'unreadable',
            reason: describeError(error),
            locations: [],
          });
        }
      },
    );
  }

  /** Every change of message, source view or source drops the pending source answer. */
  private loadSourceIfShown(): void {
    const request = ++this.sourceRequest;
    const { messageId, showSource, raw } = this.state;
    if (messageId === null || !showSource || raw !== undefined) return;
    const current = () => request === this.sourceRequest;
    void this.worker.getRawMessage(this.archiveId, messageId).then(
      (result) => {
        if (current()) this.store.update({ raw: result });
      },
      (error: unknown) => {
        if (current()) {
          this.store.update({
            raw: { kind: 'unreadable', reason: describeError(error) },
          });
        }
      },
    );
  }

  private replaceOutcome(
    outcome: MessageOutcome | undefined,
    change: Partial<ReaderState> = {},
  ): void {
    this.revokeLinks();
    this.store.update({
      ...change,
      outcome,
      attachments: this.attachmentLinks(outcome),
      eml: this.emlLink(outcome),
    });
  }

  private attachmentLinks(
    outcome: MessageOutcome | undefined,
  ): AttachmentLink[] {
    if (outcome?.kind !== 'loaded') return [];
    return attachmentDownloads(outcome.message).map(
      ({ filename, size, blob }) => ({
        filename,
        size,
        url: this.urls.create(blob),
      }),
    );
  }

  private emlLink(outcome: MessageOutcome | undefined): DownloadLink | null {
    if (outcome?.kind !== 'loaded' && outcome?.kind !== 'parse-failed') {
      return null;
    }
    // Transferred bytes always sit in an ArrayBuffer, which the worker's Uint8Array type does not say.
    const blob = new Blob([outcome.content as Uint8Array<ArrayBuffer>], {
      type: 'message/rfc822',
    });
    return {
      filename: emlFilename(
        outcome.kind === 'loaded' ? outcome.message.subject : '',
      ),
      url: this.urls.create(blob),
    };
  }

  private revokeLinks(): void {
    const { attachments, eml } = this.state;
    attachments.forEach(({ url }) => this.urls.revoke(url));
    if (eml) this.urls.revoke(eml.url);
  }
}
