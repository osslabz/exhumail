import { describeError } from '../../core/errors';
import type {
  AppWorkerApi,
  MessageOutcome,
  RawMessageOutcome,
} from '../../worker/api';
import { StateStore, type StateSource } from '../stateStore';
import type { RecipientRole } from './headerText';
import {
  attachmentDownloads,
  type AttachmentDownload,
} from './attachmentDownloads';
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

export interface AttachmentEntry {
  readonly filename: string;
  readonly size: number;
}

type Download = Pick<AttachmentDownload, 'filename' | 'content'>;

export interface ReaderState {
  /** The message the reader shows; null for none. */
  readonly messageId: number | null;
  /** Undefined while the shown message loads. */
  readonly outcome: MessageOutcome | undefined;
  readonly showSource: boolean;
  /** Undefined until the source is asked for and while it loads. */
  readonly raw: RawMessageOutcome | undefined;
  readonly remoteImagesAllowed: boolean;
  readonly attachments: readonly AttachmentEntry[];
  /** The name the stored message downloads under; null while there are no stored bytes to offer. */
  readonly emlFilename: string | null;
  readonly expandedRecipients: readonly RecipientRole[];
}

export type ReaderControls = Pick<
  ReaderModel,
  | 'toggleSource'
  | 'allowRemoteImages'
  | 'toggleRecipients'
  | 'attachmentLink'
  | 'messageLink'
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
  emlFilename: null,
  expandedRecipients: [],
};

/** The message's bytes as the archive stores them, offered also when they did not parse. */
function storedMessage(
  outcome: MessageOutcome | undefined,
): Download | undefined {
  if (outcome?.kind !== 'loaded' && outcome?.kind !== 'parse-failed') {
    return undefined;
  }
  return {
    filename: emlFilename(
      outcome.kind === 'loaded' ? outcome.message.subject : '',
    ),
    // Transferred bytes always sit in an ArrayBuffer, which the worker's Uint8Array type does not say.
    content: outcome.content as Uint8Array<ArrayBuffer>,
  };
}

export class ReaderModel implements StateSource<ReaderState> {
  private readonly store = new StateStore<ReaderState>(NO_MESSAGE);
  private messageRequest = 0;
  private sourceRequest = 0;
  private disposed = false;
  /** The shown message's attachments with their bytes, in the order of `state.attachments`. */
  private downloads: readonly AttachmentDownload[] = [];
  private stored: Download | undefined;
  // Built on click and kept until the message is replaced, so a large message is not held twice up front.
  private readonly attachmentLinks = new Map<number, DownloadLink>();
  private storedLink: DownloadLink | undefined;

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
    if (this.disposed || messageId === this.state.messageId) return;
    this.replaceOutcome(undefined, {
      messageId,
      showSource: false,
      raw: undefined,
      remoteImagesAllowed: false,
      expandedRecipients: [],
    });
    this.loadMessage();
    this.loadSourceIfShown();
  }

  /** Reads the shown message again after an index run, keeping it on screen meanwhile, and its source if shown. */
  reload(): void {
    if (this.disposed || this.state.messageId === null) return;
    this.store.update({ raw: undefined });
    this.loadMessage();
    this.loadSourceIfShown();
  }

  toggleSource(): void {
    if (this.disposed) return;
    this.store.update({ showSource: !this.state.showSource });
    this.loadSourceIfShown();
  }

  allowRemoteImages(): void {
    if (this.disposed) return;
    this.store.update({ remoteImagesAllowed: true });
  }

  /** Expands or collapses one recipient line of the shown message. */
  toggleRecipients(role: RecipientRole): void {
    if (this.disposed) return;
    const { expandedRecipients } = this.state;
    this.store.update({
      expandedRecipients: expandedRecipients.includes(role)
        ? expandedRecipients.filter((expanded) => expanded !== role)
        : [...expandedRecipients, role],
    });
  }

  /** Builds the attachment's object URL on first use; the same link until the message changes. */
  attachmentLink(index: number): DownloadLink | undefined {
    const download = this.downloads[index];
    if (this.disposed || download === undefined) return undefined;
    let link = this.attachmentLinks.get(index);
    if (link === undefined) {
      link = this.buildLink(download, 'application/octet-stream');
      this.attachmentLinks.set(index, link);
    }
    return link;
  }

  /** The stored message as .eml, built on first use. */
  messageLink(): DownloadLink | undefined {
    if (this.disposed || this.stored === undefined) return undefined;
    this.storedLink ??= this.buildLink(this.stored, 'message/rfc822');
    return this.storedLink;
  }

  /** Revokes every link and builds none after; answers that arrive later change nothing. */
  dispose(): void {
    this.disposed = true;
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
    this.downloads =
      outcome?.kind === 'loaded' ? attachmentDownloads(outcome.message) : [];
    this.stored = storedMessage(outcome);
    this.store.update({
      ...change,
      outcome,
      attachments: this.downloads.map(({ filename, size }) => ({
        filename,
        size,
      })),
      emlFilename: this.stored?.filename ?? null,
    });
  }

  private buildLink(download: Download, type: string): DownloadLink {
    const blob = new Blob([download.content], { type });
    return { filename: download.filename, url: this.urls.create(blob) };
  }

  private revokeLinks(): void {
    this.attachmentLinks.forEach(({ url }) => this.urls.revoke(url));
    this.attachmentLinks.clear();
    if (this.storedLink) this.urls.revoke(this.storedLink.url);
    this.storedLink = undefined;
  }
}
