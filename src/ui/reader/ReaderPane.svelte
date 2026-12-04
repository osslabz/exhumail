<script lang="ts">
  import type * as Comlink from 'comlink';
  import { describeError } from '../../core/errors';
  import { RAW_SOURCE_LIMIT } from '../../core/parse/decodeRawMessage';
  import {
    findHighlightRanges,
    highlightTermsOf,
  } from '../../core/query/highlightTerms';
  import { parseQuery } from '../../core/query/parseQuery';
  import type {
    AppWorkerApi,
    FolderSource,
    LocationInfo,
    MessageOutcome,
    RawMessageOutcome,
  } from '../../worker/api';
  import { formatBytes } from '../archive/formatBytes';
  import ReopenFolder from '../folderAccess/ReopenFolder.svelte';
  import { fromLabel, subjectLabel } from '../list/rowText';
  import { formatLongDate, isoDate } from '../text/formatDate';
  import { attachmentDownloads } from './attachmentDownloads';
  import { emlFilename } from './safeFilename';
  import { cidImageUris } from './cidImages';
  import { copiesHeading, formatAddresses } from './headerText';
  import MessageFrame from './MessageFrame.svelte';
  import { messageDocument } from './messageDocument';
  import { sanitizeMessageHtml } from './sanitizeMessageHtml';
  import { textSegments } from './textSegments';

  interface Props {
    worker: Comlink.Remote<AppWorkerApi>;
    messageId: number | null;
    /** Changes when the index changed, so the open message is read again. */
    reloadKey: number;
    /** The list's current search text, whose terms are marked in the body. */
    query: string;
    onReindex: () => void;
    onPickFolder: (source: FolderSource) => void;
    onSelectFolder: (folderPath: string) => void;
  }

  const {
    worker,
    messageId,
    reloadKey,
    query,
    onReindex,
    onPickFolder,
    onSelectFolder,
  }: Props = $props();

  const REMOTE_BANNER_TEXT = 'Remote images in this message are blocked.';
  const REMOTE_IMAGES_TITLE =
    'Loads remote images for this message only. Remote stylesheets, fonts and CSS backgrounds stay blocked.';

  let outcome = $state.raw<MessageOutcome>();
  let raw = $state.raw<RawMessageOutcome>();
  let showSource = $state(false);
  let allowRemoteImages = $state(false);
  let attachmentLinks = $state<
    { filename: string; size: number; url: string }[]
  >([]);

  // Reading a message starts from a clean slate: no opt-in, no source view.
  $effect(() => {
    void messageId;
    outcome = undefined;
    showSource = false;
    allowRemoteImages = false;
  });

  // A new run of the index can change what the message resolves to, so the same message loads again.
  $effect(() => {
    const id = messageId;
    void reloadKey;
    raw = undefined;
    if (id === null) return;
    let selected = true;
    worker
      .getMessage(id)
      .then((result) => {
        if (selected) outcome = result;
      })
      .catch((error: unknown) => {
        if (selected) {
          outcome = {
            kind: 'unreadable',
            reason: describeError(error),
            locations: [],
          };
        }
      });
    return () => {
      selected = false;
    };
  });

  $effect(() => {
    const id = messageId;
    if (id === null || !showSource || raw !== undefined) return;
    let selected = true;
    worker
      .getRawMessage(id)
      .then((result) => {
        if (selected) raw = result;
      })
      .catch((error: unknown) => {
        if (selected)
          raw = { kind: 'unreadable', reason: describeError(error) };
      });
    return () => {
      selected = false;
    };
  });

  const message = $derived(outcome?.kind === 'loaded' ? outcome.message : null);

  $effect(() => {
    const links = (message ? attachmentDownloads(message) : []).map(
      ({ filename, size, blob }) => ({
        filename,
        size,
        url: URL.createObjectURL(blob),
      }),
    );
    attachmentLinks = links;
    return () => links.forEach(({ url }) => URL.revokeObjectURL(url));
  });

  const emlDownload = $derived(
    outcome?.kind === 'loaded' || outcome?.kind === 'parse-failed'
      ? {
          content: outcome.content,
          filename: emlFilename(
            outcome.kind === 'loaded' ? outcome.message.subject : '',
          ),
        }
      : null,
  );
  let emlLink = $state<{ filename: string; url: string } | null>(null);

  $effect(() => {
    if (!emlDownload) {
      emlLink = null;
      return;
    }
    const { content, filename } = emlDownload;
    // Transferred bytes always sit in an ArrayBuffer, which the worker's Uint8Array type does not say.
    const url = URL.createObjectURL(
      new Blob([content as Uint8Array<ArrayBuffer>], {
        type: 'message/rfc822',
      }),
    );
    emlLink = { filename, url };
    return () => URL.revokeObjectURL(url);
  });

  const terms = $derived(highlightTermsOf(parseQuery(query).ast));
  const cidImages = $derived(
    message?.html === undefined
      ? new Map<string, string>()
      : cidImageUris(message.attachments, message.html),
  );
  const html = $derived.by(() => {
    if (message?.html === undefined) return undefined;
    try {
      return {
        parts: sanitizeMessageHtml(message.html, {
          allowRemoteImages,
          cidImages,
          highlightTerms: terms,
        }),
      };
    } catch (error) {
      return { failure: describeError(error) };
    }
  });
  const textBody = $derived(
    message && message.html === undefined
      ? textSegments(
          message.text ?? '',
          findHighlightRanges(message.text ?? '', terms),
        )
      : [],
  );
  const showBanner = $derived(
    !showSource && !allowRemoteImages && (html?.parts?.loadableImages ?? 0) > 0,
  );
  const locations = $derived<LocationInfo[]>(
    outcome && 'locations' in outcome ? outcome.locations : [],
  );
  const hasSource = $derived(
    outcome?.kind === 'loaded' || outcome?.kind === 'parse-failed',
  );
</script>

{#snippet failure(
  kind:
    'files-unavailable' | 'stale' | 'not-found' | 'unreadable' | 'parse-failed',
  reason: string,
)}
  {#if kind === 'files-unavailable'}
    <div
      data-testid="reader-needs-folder"
      data-message-id={messageId}
      class="notice"
    >
      <p>Open the folder again to read messages.</p>
      <ReopenFolder
        testId="reopen-folder"
        label="Open folder again"
        onpick={onPickFolder}
      />
    </div>
  {:else}
    <div data-testid="reader-error" data-message-id={messageId} class="notice">
      {#if kind === 'stale'}
        <p>
          The mailbox changed after it was indexed. Index it again to read this
          message.
        </p>
        <button type="button" data-testid="reindex" onclick={onReindex}>
          Index again
        </button>
      {:else if kind === 'not-found'}
        <p>This message is no longer in the index.</p>
      {:else if kind === 'parse-failed'}
        <p>Exhumail could not parse this message: {reason}</p>
      {:else}
        <p>Exhumail could not read this message: {reason}</p>
      {/if}
    </div>
  {/if}
{/snippet}

<div class="reader">
  <!-- Always present, so a banner that appears with a message is announced. -->
  <div
    class="visually-hidden"
    aria-live="polite"
    data-testid="remote-announcement"
  >
    {showBanner ? REMOTE_BANNER_TEXT : ''}
  </div>
  {#if messageId === null}
    <p class="placeholder" data-testid="reader-placeholder">
      Select a message to read it.
    </p>
  {:else if outcome === undefined}
    <p class="placeholder" data-testid="reader-loading">Loading message…</p>
  {:else}
    {#if outcome.kind === 'loaded'}
      <div
        data-testid="message-headers"
        data-message-id={messageId}
        class="headers"
      >
        <h2 data-testid="header-subject">
          {subjectLabel(outcome.message.subject)}
        </h2>
        <dl>
          <dt>From</dt>
          <dd data-testid="header-from">
            {fromLabel(formatAddresses(outcome.message.addresses, 'from'))}
          </dd>
          <dt>To</dt>
          <dd data-testid="header-to">
            {formatAddresses(outcome.message.addresses, 'to')}
          </dd>
          {#if formatAddresses(outcome.message.addresses, 'cc') !== ''}
            <dt>Cc</dt>
            <dd data-testid="header-cc">
              {formatAddresses(outcome.message.addresses, 'cc')}
            </dd>
          {/if}
          <dt>Date</dt>
          <dd>
            <time
              data-testid="header-date"
              datetime={isoDate(outcome.message.date)}
            >
              {formatLongDate(outcome.message.date)}
            </time>
          </dd>
        </dl>
      </div>
    {/if}

    {#if locations.length > 1}
      <section data-testid="message-locations" class="locations">
        <h3>{copiesHeading(locations)}</h3>
        <ul>
          {#each locations as location (location.id)}
            {@const label = `${location.folderPath.normalize('NFC')}${location.deleted ? ' (deleted)' : ''}`}
            <li>
              {#if location.listed}
                <button
                  type="button"
                  data-testid="message-location"
                  data-shown={location.shown ? 'true' : undefined}
                  aria-current={location.shown ? 'true' : undefined}
                  onclick={() => onSelectFolder(location.folderPath)}
                >
                  {label}
                </button>
              {:else}
                <span
                  data-testid="message-location"
                  data-shown={location.shown ? 'true' : undefined}
                  aria-current={location.shown ? 'true' : undefined}
                >
                  {label}
                </span>
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if hasSource}
      <div class="bar">
        {#if attachmentLinks.length > 0}
          <ul data-testid="message-attachments" class="attachments">
            {#each attachmentLinks as link (link.url)}
              <li>
                <a
                  data-testid="attachment-link"
                  href={link.url}
                  download={link.filename}
                >
                  {link.filename} ({formatBytes(link.size)})
                </a>
              </li>
            {/each}
          </ul>
        {/if}
        <div class="actions">
          {#if emlLink}
            <a
              data-testid="download-eml"
              href={emlLink.url}
              download={emlLink.filename}
            >
              Download message
            </a>
          {/if}
          <button
            type="button"
            data-testid="toggle-source"
            aria-pressed={showSource}
            onclick={() => (showSource = !showSource)}
          >
            Source
          </button>
        </div>
      </div>
    {/if}

    {#if showBanner}
      <p data-testid="remote-banner" class="banner">
        {REMOTE_BANNER_TEXT}
        <button
          type="button"
          data-testid="load-remote"
          title={REMOTE_IMAGES_TITLE}
          onclick={() => (allowRemoteImages = true)}
        >
          Load remote images
        </button>
      </p>
    {/if}

    <div class="body">
      {#if showSource}
        {#if raw === undefined}
          <p class="placeholder" data-testid="reader-loading">
            Loading message…
          </p>
        {:else if raw.kind === 'loaded'}
          {#if raw.truncated}
            <p data-testid="source-truncated" class="note">
              Showing the first {formatBytes(RAW_SOURCE_LIMIT)} of {formatBytes(
                raw.size,
              )}.
            </p>
          {/if}
          <!-- A scrollable region must be focusable to scroll by keyboard. -->
          <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
          <pre
            data-testid="message-source"
            class="text source"
            role="region"
            aria-label="Message source"
            tabindex="0">{raw.text}</pre>
        {:else}
          {@render failure(
            raw.kind,
            raw.kind === 'unreadable' ? raw.reason : '',
          )}
        {/if}
      {:else if outcome.kind === 'loaded'}
        {#if html?.parts}
          <MessageFrame
            srcdoc={messageDocument(html.parts, { allowRemoteImages })}
          />
        {:else if html?.failure !== undefined}
          {@render failure('unreadable', html.failure)}
        {:else}
          <pre
            data-testid="message-text"
            class="text">{#each textBody as segment, index (index)}{#if segment.marked}<mark
                  >{segment.text}</mark
                >{:else}{segment.text}{/if}{/each}</pre>
        {/if}
      {:else}
        {@render failure(
          outcome.kind,
          'reason' in outcome ? outcome.reason : '',
        )}
      {/if}
    </div>
  {/if}
</div>

<style>
  .reader {
    display: flex;
    flex-direction: column;
    min-height: 100%;
  }

  .placeholder {
    margin: 0;
    padding: 1rem;
  }

  .headers {
    padding: 1rem 1rem 0.5rem;
    border-bottom: 1px solid var(--border);
  }

  h2 {
    margin: 0 0 0.5rem;
    font-size: 1.25rem;
    overflow-wrap: anywhere;
  }

  dl {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 0.125rem 0.75rem;
    margin: 0;
  }

  dt {
    color: var(--muted);
    text-align: right;
  }

  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .locations {
    padding: 0.5rem 1rem;
    border-bottom: 1px solid var(--border);
  }

  h3 {
    margin: 0 0 0.25rem;
    font-size: 0.875rem;
    color: var(--muted);
  }

  .locations ul {
    margin: 0;
    padding-left: 1.25rem;
  }

  .locations button {
    justify-content: flex-start;
    min-height: 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font-size: inherit;
    text-align: left;
  }

  .locations [data-shown='true'] {
    font-weight: 600;
  }

  .bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.5rem 1rem;
    border-bottom: 1px solid var(--border);
  }

  .attachments {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .attachments a {
    display: inline-block;
    padding: 0.125rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: 0.75rem;
    color: var(--accent);
    text-decoration: none;
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    margin-left: auto;
  }

  .actions a {
    color: var(--accent);
  }

  .body {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
  }

  .banner {
    margin: 0;
    padding: 0.5rem 1rem;
    background: var(--pane);
    border-bottom: 1px solid var(--border);
  }

  .note {
    margin: 0;
    padding: 0.5rem 1rem;
    color: var(--muted);
  }

  .notice {
    padding: 1rem;
  }

  .notice p {
    margin: 0 0 0.5rem;
  }

  .text {
    flex: 1 1 auto;
    margin: 0;
    padding: 1rem;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-family: inherit;
  }

  /* After .text: wrapping very long lines froze WebKit for seconds. */
  .source {
    overflow-x: auto;
    white-space: pre;
    overflow-wrap: normal;
    font-family: ui-monospace, monospace;
  }
</style>
