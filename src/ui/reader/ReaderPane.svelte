<script lang="ts">
  import { untrack } from 'svelte';
  import { describeError } from '../../core/errors';
  import { RAW_SOURCE_LIMIT } from '../../core/parse/decodeRawMessage';
  import { findHighlightRanges } from '../../core/query/highlightTerms';
  import type { MessageRow } from '../../core/query/searchMessages';
  import type { FolderSource, LocationInfo } from '../../worker/api';
  import { formatBytes } from '../archive/formatBytes';
  import FolderPicker from '../folderAccess/FolderPicker.svelte';
  import { currentFocusArea } from '../keyboard/focusArea';
  import { fromLabel, senderLabel, subjectLabel } from '../list/rowText';
  import { formatLongDate, isoDate } from '../text/formatDate';
  import { cidImageUris } from './cidImages';
  import {
    copiesHeading,
    formatAddresses,
    recipientLine,
    type RecipientLine,
    type RecipientRole,
  } from './headerText';
  import MarkedText from './MarkedText.svelte';
  import MessageFrame from './MessageFrame.svelte';
  import { messageDocument } from './messageDocument';
  import type {
    DownloadLink,
    ReaderControls,
    ReaderState,
  } from './readerModel';
  import { sanitizeMessageHtml } from './sanitizeMessageHtml';
  import { findTextLinks } from './plainTextLinks';
  import { textRuns } from './textSegments';

  interface Props {
    reader: ReaderState;
    /** The shown message as the list showed it; its headers stand in while the message can't be read. */
    readerRow: MessageRow | undefined;
    controls: ReaderControls;
    /** The search words marked in the body; another array sanitizes the body again. */
    highlightTerms: readonly string[];
    /** Indexing a changed mailbox needs the folder picked again. */
    reindexNeedsFolder: boolean;
    /** A banner above offers the folder pick, so the reader points there instead of offering a second picker. */
    bannerOffersFolder: boolean;
    onReindex: () => void;
    onPickFolder: (source: FolderSource) => void;
    onSelectFolder: (folderPath: string) => void;
    onFocusReader: () => void;
    /** Called when the message goes away while the reader holds focus. */
    onFocusLost: () => void;
  }

  const {
    reader,
    readerRow,
    controls,
    highlightTerms,
    reindexNeedsFolder,
    bannerOffersFolder,
    onReindex,
    onPickFolder,
    onSelectFolder,
    onFocusReader,
    onFocusLost,
  }: Props = $props();
  const uid = $props.id();

  const REMOTE_BANNER_TEXT = 'Remote images in this message are blocked.';
  const REMOTE_IMAGES_TITLE =
    'Loads remote images for this message only. Remote stylesheets, fonts and CSS backgrounds stay blocked.';

  const message = $derived(
    reader.outcome?.kind === 'loaded' ? reader.outcome.message : null,
  );
  // Read apart from the snapshot, so a source toggle does not sanitize the body again.
  const remoteImagesAllowed = $derived(reader.remoteImagesAllowed);
  const expandedRecipients = $derived(reader.expandedRecipients);
  const toLine = $derived(
    message &&
      recipientLine(message.addresses, 'to', expandedRecipients.includes('to')),
  );
  const ccLine = $derived(
    message &&
      recipientLine(message.addresses, 'cc', expandedRecipients.includes('cc')),
  );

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
          allowRemoteImages: remoteImagesAllowed,
          cidImages,
          highlightTerms,
        }),
      };
    } catch (error) {
      return { failure: describeError(error) };
    }
  });
  const plainText = $derived(
    message && message.html === undefined ? (message.text ?? '') : undefined,
  );
  // Apart from the runs, so a changed search does not look for links again.
  const textLinks = $derived(
    plainText === undefined ? [] : findTextLinks(plainText),
  );
  const textBody = $derived(
    plainText === undefined
      ? []
      : textRuns(
          plainText,
          textLinks,
          findHighlightRanges(plainText, highlightTerms),
        ),
  );
  const showBanner = $derived(
    !reader.showSource &&
      !remoteImagesAllowed &&
      (html?.parts?.loadableImages ?? 0) > 0,
  );
  const locations = $derived<LocationInfo[]>(
    reader.outcome && 'locations' in reader.outcome
      ? reader.outcome.locations
      : [],
  );
  const hasSource = $derived(
    reader.outcome?.kind === 'loaded' ||
      reader.outcome?.kind === 'parse-failed',
  );

  const messageId = $derived(reader.messageId);
  let focusLost = false;

  // Before the DOM update, while a control of the message that goes away still holds the focus.
  $effect.pre(() => {
    if (messageId !== null) return;
    untrack(() => {
      focusLost = currentFocusArea(document) === 'reader';
    });
  });

  $effect(() => {
    if (messageId !== null) return;
    untrack(() => {
      if (!focusLost) return;
      focusLost = false;
      onFocusLost();
    });
  });

  // The button goes away with the banner, and its focus would fall back to the page.
  function loadRemoteImages() {
    controls.allowRemoteImages();
    onFocusReader();
  }

  // The URL exists only from the click on; the link goes into the body because Svelte owns the reader's nodes.
  function saveDownload(link: DownloadLink | undefined) {
    if (link === undefined) return;
    const anchor = document.createElement('a');
    anchor.href = link.url;
    anchor.download = link.filename;
    anchor.hidden = true;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  }
</script>

{#snippet failure(
  kind:
    'files-unavailable' | 'stale' | 'not-found' | 'unreadable' | 'parse-failed',
  reason: string,
)}
  {#if kind === 'files-unavailable'}
    {#if readerRow?.id === reader.messageId}
      <div class="headers" data-testid="indexed-headers">
        <h2 data-testid="indexed-subject" dir="auto">
          {subjectLabel(readerRow.subject)}
        </h2>
        <dl>
          <dt class="muted">From</dt>
          <dd data-testid="indexed-from" dir="auto">
            {senderLabel(readerRow)}
          </dd>
          {#if readerRow.date !== null}
            <dt class="muted">Date</dt>
            <dd>
              <time
                data-testid="indexed-date"
                datetime={isoDate(readerRow.date)}
              >
                {formatLongDate(readerRow.date)}
              </time>
            </dd>
          {/if}
        </dl>
      </div>
    {/if}
    <div
      data-testid="reader-needs-folder"
      data-message-id={reader.messageId}
      class="notice"
    >
      {#if bannerOffersFolder}
        <p>Open the folder again from the bar above to read this message.</p>
      {:else}
        <p>Open the folder again to read messages.</p>
        <FolderPicker
          testId="reopen-folder"
          label="Open folder again"
          onPick={onPickFolder}
        />
      {/if}
    </div>
  {:else}
    <div
      data-testid="reader-error"
      data-message-id={reader.messageId}
      class="notice"
    >
      {#if kind === 'stale' && reindexNeedsFolder}
        <p>
          The mailbox changed after it was indexed. Open the folder again to
          index it and read this message.
        </p>
        <FolderPicker
          testId="reindex-folder"
          label="Open folder again"
          onPick={onPickFolder}
        />
      {:else if kind === 'stale'}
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
        <p>Exhumail could not parse this message.</p>
      {:else}
        <p>Exhumail could not read this message: {reason}</p>
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet recipients(role: RecipientRole, line: RecipientLine, id: string)}
  {line.text}
  {#if line.collapsible}
    {@const expanded = expandedRecipients.includes(role)}
    <button
      type="button"
      class="link-button"
      aria-expanded={expanded}
      aria-controls={id}
      onclick={() => controls.toggleRecipients(role)}
    >
      {expanded ? 'Show fewer' : `Show all ${line.total}`}
    </button>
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
  {#if reader.messageId === null}
    <p class="placeholder" data-testid="reader-placeholder">
      Select a message to read it.
    </p>
  {:else if reader.outcome === undefined}
    <p class="placeholder" data-testid="reader-loading">Loading message…</p>
  {:else}
    {#if reader.outcome.kind === 'loaded'}
      <div
        data-testid="message-headers"
        data-message-id={reader.messageId}
        class="headers"
      >
        <h2 data-testid="header-subject" dir="auto">
          {subjectLabel(reader.outcome.message.subject)}
        </h2>
        <dl>
          <dt class="muted">From</dt>
          <dd data-testid="header-from" dir="auto">
            {fromLabel(
              formatAddresses(reader.outcome.message.addresses, 'from'),
            )}
          </dd>
          {#if toLine}
            <dt class="muted">To</dt>
            <dd id="{uid}-to" data-testid="header-to" dir="auto">
              {@render recipients('to', toLine, `${uid}-to`)}
            </dd>
          {/if}
          {#if ccLine && ccLine.text !== ''}
            <dt class="muted">Cc</dt>
            <dd id="{uid}-cc" data-testid="header-cc" dir="auto">
              {@render recipients('cc', ccLine, `${uid}-cc`)}
            </dd>
          {/if}
          <dt class="muted">Date</dt>
          <dd>
            <time
              data-testid="header-date"
              datetime={isoDate(reader.outcome.message.date)}
            >
              {formatLongDate(reader.outcome.message.date)}
            </time>
          </dd>
        </dl>
      </div>
    {/if}

    {#if locations.length > 1}
      <section data-testid="message-locations" class="locations">
        <h3 class="muted">{copiesHeading(locations)}</h3>
        <ul>
          {#each locations as location (location.id)}
            {@const label = `${location.folderPath.normalize('NFC')}${location.deleted ? ' (deleted)' : ''}`}
            <li>
              {#if location.listed}
                <button
                  type="button"
                  class="link-button"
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
        {#if reader.attachments.length > 0}
          <ul data-testid="message-attachments" class="attachments">
            {#each reader.attachments as attachment, index (index)}
              {@const size = formatBytes(attachment.size)}
              <li>
                <button
                  type="button"
                  data-testid="attachment-link"
                  onclick={() => saveDownload(controls.attachmentLink(index))}
                >
                  <bdi>{attachment.filename}</bdi> ({size})
                </button>
              </li>
            {/each}
          </ul>
        {/if}
        <div class="actions">
          {#if reader.emlFilename !== null}
            <button
              type="button"
              class="link-button"
              data-testid="download-eml"
              onclick={() => saveDownload(controls.messageLink())}
            >
              Download message
            </button>
          {/if}
          <button
            type="button"
            data-testid="toggle-source"
            aria-pressed={reader.showSource}
            onclick={() => controls.toggleSource()}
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
          onclick={loadRemoteImages}
        >
          Load remote images
        </button>
      </p>
    {/if}

    <div class="body">
      {#if reader.showSource}
        {#if reader.raw === undefined}
          <p class="placeholder" data-testid="reader-loading">
            Loading message…
          </p>
        {:else if reader.raw.kind === 'loaded'}
          {#if reader.raw.truncated}
            <p data-testid="source-truncated" class="note muted">
              Showing the first {formatBytes(RAW_SOURCE_LIMIT)} of {formatBytes(
                reader.raw.size,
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
            tabindex="0">{reader.raw.text}</pre>
        {:else}
          {@render failure(
            reader.raw.kind,
            reader.raw.kind === 'unreadable' ? reader.raw.reason : '',
          )}
        {/if}
      {:else if reader.outcome.kind === 'loaded'}
        {#if html?.parts}
          <MessageFrame
            srcdoc={messageDocument(html.parts, {
              allowRemoteImages: remoteImagesAllowed,
            })}
          />
        {:else if html?.failure !== undefined}
          {@render failure('unreadable', html.failure)}
        {:else}
          <pre
            data-testid="message-text"
            class="text">{#each textBody as run, index (index)}{#if run.href === undefined}<MarkedText
                  segments={run.segments}
                />{:else}<a
                  href={run.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  ><MarkedText segments={run.segments} /></a
                >{/if}{/each}</pre>
        {/if}
      {:else}
        {@render failure(
          reader.outcome.kind,
          'reason' in reader.outcome ? reader.outcome.reason : '',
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
    font-size: var(--text-xl);
    overflow-wrap: anywhere;
  }

  dl {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 0.125rem 0.75rem;
    margin: 0;
  }

  dt {
    text-align: right;
  }

  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }

  dd .link-button {
    font-size: inherit;
    text-decoration: underline;
  }

  .locations {
    padding: 0.5rem 1rem;
    border-bottom: 1px solid var(--border);
  }

  h3 {
    margin: 0 0 0.25rem;
    font-size: var(--text-sm);
  }

  .locations ul {
    margin: 0;
    padding-left: 1.25rem;
  }

  .locations button {
    font-size: inherit;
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

  .attachments button {
    min-height: 0;
    padding: 0.125rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-chip);
    background: none;
    color: var(--accent);
    font-size: inherit;
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    margin-left: auto;
  }

  .actions .link-button {
    font-size: inherit;
    text-decoration: underline;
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

  /* The browser's link color has too little contrast on the dark mark background. */
  .text a :global(mark) {
    color: var(--fg);
  }

  /* After .text: wrapping very long lines froze WebKit for seconds. */
  .source {
    overflow-x: auto;
    white-space: pre;
    overflow-wrap: normal;
    font-family: ui-monospace, monospace;
  }
</style>
