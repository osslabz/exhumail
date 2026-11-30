# Project Briefing: Exhumail

**Exhumail** ("exhume your mail") is a **browser-only** app (HTML/CSS/JS, no backend, no install) for opening, browsing and **searching** old email archives that the original clients can no longer open. Everything runs locally in the browser; no data ever leaves the machine. Strictly **read-only**: source files are never modified.

Naming: use `exhumail` for the npm package name, the repo, the PWA `short_name`, and the prefixes for OPFS/IndexedDB keys. Use "Exhumail" in UI text.

Must work on macOS and Windows in current Chrome/Edge (primary) and Firefox/Safari (secondary, possibly with reduced convenience).

Target formats:
1. **mbox** (Postbox, Thunderbird, Apple Mail export, Google Takeout, …): v1
2. **The Bat! `.tbb`** (unencrypted message base): v1
3. Out of scope for now: The Bat! `.tbk` backups (compressed, proprietary), encrypted `.ebb` (AES-128-CBC, key derivation unknown), Outlook PST

## Startup behaviour (requirement)
1. **An archive is already known** → show it immediately.
2. **No archive known** → a start screen asking the user to open a folder (button + drag & drop of a folder onto the page).
3. **The chosen folder contains no recognizable archive** → say so clearly and let the user pick another folder.

**Browser constraint:** a web page cannot read the folder it was started from on its own. Even from `file://` it can't list or read neighbouring files without a user action. So "already known" means:
- **Chrome/Edge:** keep the `FileSystemDirectoryHandle` from `showDirectoryPicker()` in IndexedDB. On startup, `queryPermission()` it. If permission is still granted, load the archive directly. If not, show a one-click **"Reopen <folder name>"** button, because `requestPermission()` needs a user gesture.
- **Firefox/Safari:** there's no persistent folder handle. Show the start screen, with `<input type="file" webkitdirectory>` and folder drag & drop (`webkitGetAsEntry`). If an index for this archive already exists (matched by a fingerprint of folder name plus file names, sizes and mtimes), reuse it instead of re-indexing.
- **Optional URL parameter:** `?archive=<name>` selects among several remembered archives.

**Archive detection** (recursive scan of the chosen folder):
- `.tbb` files, checked by their magic bytes.
- mbox files: no extension or `.mbox`, with content starting with `From `. Skip `.msf`, `#PB#` and `.tbn`/`.tbi` files.
- Postbox/Thunderbird profile layout: `Mail/Local Folders`, `ImapMail`, and `.sbd/` subfolders. Accept a whole profile folder as well as a single mail folder.
- The folder tree in the UI mirrors what was found.

## Tech stack (decided)
- **TypeScript + Vite + Svelte 5.** The output is a static `dist/` folder.
- **Distribution:**
  - *Primary:* a static site plus a PWA (installable, works offline). It can be hosted anywhere static (GitHub Pages etc.), or served locally with any static server.
  - *Secondary:* a single-file build (`vite-plugin-singlefile`, with Worker and WASM inlined) that can be copied anywhere and opened from `file://`.
  - **Spike in M0:** check which APIs work from `file://` in each browser: File System Access, IndexedDB, OPFS, Workers. Where persistence isn't available, fall back to an in-memory index that is rebuilt every session.
- **Search:** the official SQLite WASM build (`@sqlite.org/sqlite-wasm`, which includes FTS5), running in a **Web Worker**. It persists to OPFS through the **`opfs-sahpool` VFS**, which doesn't need COOP/COEP headers and so works on plain static hosting.
- **Parsing:** `postal-mime` for MIME, charsets and encoded headers. `TextDecoder` handles legacy charsets.
- **HTML sanitizing:** DOMPurify.
- **UI:** virtualized message list (must handle 100k+ messages smoothly).
- **Tests:** Vitest for the core, Playwright for end-to-end in Chromium, Firefox and WebKit.
- **CI:** GitHub Actions running lint, typecheck, test and build, plus deployment of the static site.

## Repository layout
```
/src/core           # framework-free TS: readers, parsing, indexing, query parser, search (runs in the Worker)
/src/worker         # Worker entry: SQLite init, indexing jobs, search API (Comlink or postMessage RPC)
/src/ui             # Svelte app: start screen, folder tree, list, search bar, reader pane
/scripts            # fixture generators (synthetic mbox + TBB)
/fixtures           # GENERATED files only
/tests              # unit (Vitest) + e2e (Playwright)
```
`/src/core` must not depend on the DOM, so it can be tested in Node.

## Architecture
```
UI thread:  folder access (handle / input / drop) → file list ─┐
                                                               ▼
Worker:     format reader (mbox | tbb)  →  RawMessage { sourceId, offset, len, flags? }
            → postal-mime → ParsedMessage
            → indexer (batched transactions, progress events)
            → SQLite-WASM (attributes + FTS5) on OPFS
UI  ⇄ Worker RPC: search, getMessage, listFolders, startIndex  /  events: indexProgress
```
- **Raw messages are NOT copied into the DB.** Store the source path plus byte offset and length, and read the original bytes when a message is opened (`file.slice(offset, offset+len)`). This needs a `File` again: from the stored handle on Chromium, or from the files picked this session elsewhere.
- **Read in chunks** with `File.slice()` (e.g. 4–16 MB) and never load a whole multi-GB file. File objects or handles are passed to the Worker, which reads them itself.
- Readers sit behind a common interface (`MailboxReader`, an async iterator of `RawMessage`) so new formats can be plugged in.

## Format details

### mbox
- One file per folder, usually with no extension. In the Thunderbird/Postbox layout, subfolders are in `<Folder>.sbd/`. Ignore `.msf` and `#PB#` files (indexes and caches).
- Postbox profile paths: `PostboxApp/Profiles/<profile>/Mail/Local Folders` and `.../ImapMail` (IMAP caches may be incomplete).
- Split at lines starting with `From `. **A line can be cut across a chunk boundary**, so carry the partial line into the next chunk. Undo the `>From ` escaping in bodies (mboxrd/mboxo variants).

### The Bat! `.tbb` (reverse-engineered, unofficial; see Felix Schwarz's spec / CPAN `TheBat::Read_TBB`)
- One `MESSAGES.TBB` per folder, plus a `.tbn` index that holds memos and colors and is **not needed**. IMAP folders use hex names like `0C19C81E.TBB`. Older versions used `.tbi` instead of `.tbn`.
- **File header:** fixed `0x0C08` bytes, starting with the magic `20 06 79 19 08 0C`; the rest is zeros.
- **Per message:** a header, then the raw RFC 822 message. Read all fields with a `DataView`, little-endian.
  - bytes 0–3: magic `21 09 70 19`
  - bytes 4–5: header length (normally `0x30` = 48). **Use this value; don't hardcode 48.**
  - bytes 12–15: received time as a Unix timestamp
  - bytes 20–23: status flags. bit 0 deleted, bit 1 read, bit 2 answered, bit 3 parked, bit 4 has attachment, bit 5 attachment deleted, bit 6 flagged, bit 7 forwarded
  - bytes 28–31: color group
  - bytes 32–35: priority (`0` normal, `5` high, `0xFFFFFFFB` low)
  - bytes 36–39: length of the RFC 822 message
- Newer The Bat! versions may differ, so implement **defensively**:
  - check the magic numbers,
  - bounds-check every length,
  - on corruption, resync by scanning forward for the next message magic,
  - log anomalies with their offsets.
- Show deleted messages only behind a toggle.

## Database / search
```sql
CREATE TABLE source  (id INTEGER PRIMARY KEY, path TEXT UNIQUE, format TEXT, size INTEGER, mtime INTEGER, folder_path TEXT);
CREATE TABLE message (id INTEGER PRIMARY KEY, source_id INTEGER, byte_offset INTEGER, byte_len INTEGER,
                      date INTEGER, subject TEXT, message_id TEXT, content_hash TEXT,
                      flags INTEGER, has_attachment INTEGER, size INTEGER);
CREATE TABLE address (message_id INTEGER, role TEXT, name TEXT, email TEXT COLLATE NOCASE);  -- from/to/cc/bcc
CREATE TABLE attachment (message_id INTEGER, filename TEXT, mime TEXT, size INTEGER);
CREATE VIRTUAL TABLE fts USING fts5(subject, sender, recipients, body, attachment_names,
                                    content='', tokenize='unicode61 remove_diacritics 2');
CREATE VIRTUAL TABLE fts_tri USING fts5(subject, sender, recipients, content='', tokenize='trigram');
```
- Add indexes on `address(email, role)`, `message(date)` and `message(message_id)`.
- **Why the trigram table:** German compound words. A search for "rechnung" must find "Stromrechnung". The body uses unicode61 for now; trigram on the body can come later, since it makes the index much bigger.
- **Query syntax** (own parser that produces SQL plus an FTS5 MATCH expression):
  - free text, `"phrase"`, `prefix*`
  - `from:`, `to:`, `cc:`, `subject:`, `folder:`
  - `has:attachment`, `is:unread|flagged|deleted`
  - `before:YYYY[-MM[-DD]]`, `after:`
  - `-term` (NOT), `OR`
  - Rank with bm25 by default; sorting by date is optional.
- **Highlighting** happens in TS after the message is loaded, because a contentless FTS table has no text for `snippet()` to use.
- **One DB per archive** in OPFS, keyed by the archive fingerprint.
- **Incremental indexing:** skip source files whose size and mtime haven't changed.
- **Dedup** by Message-ID plus content hash: the same mail in several folders shows up as one hit with several locations.
- **Body text for the index:** convert HTML to text with DOMParser (in the UI thread) or a small HTML-to-text routine (in the Worker). Decode all charsets; legacy windows-1251, koi8-r and iso-8859-x are common in these archives. Optionally strip quoted replies.
- **Storage:** call `navigator.storage.persist()` and show storage usage. The UI must handle the browser clearing storage by re-indexing.

## Security (important: rendering untrusted HTML)
- Message HTML goes through **DOMPurify**, then is shown in an `<iframe sandbox>` **without** `allow-scripts`, using `srcdoc` and a strict CSP `<meta>` tag.
- The app itself ships a strict CSP: no remote scripts, and `connect-src 'self'`.
- **Remote content (images, CSS) is blocked by default**, with a per-message "load remote content" button.
- `cid:` inline images are resolved from the attachment parts and shown through Blob URLs.
- Attachments are downloaded through Blob URLs and never opened automatically.
- No analytics, no network calls apart from loading the app itself.

## Milestones
- **M0:** scaffold (Vite + Svelte + TS + Worker + SQLite-WASM hello world with FTS5 on opfs-sahpool), CI, and the **`file://` / browser-capability spike** (Chrome, Edge, Firefox, Safari), with results written down in `docs/browser-support.md`.
- **M1:** start screen and folder access (picker, input, drag & drop, remembered handle with the "Reopen" flow), archive detection, and the folder tree. Show "No archive found" when nothing is detected.
- **M2:** mbox reader plus parsing. Tests with generated fixtures covering multipart, charsets, encoded headers, `>From` escaping and splits at chunk boundaries.
- **M3:** indexer, schema and query parser, with property tests for the parser. Benchmark on a synthetic archive of 100k mails, measuring indexing throughput and query latency.
- **M4:** UI: virtualized result list, search bar with live results, reader pane (headers, sanitized body, attachments), indexing progress, raw source view.
- **M5:** `.tbb` reader, plus a generator that writes synthetic TBB files according to the spec above, plus corruption and resync tests.
- **M6:** polish: incremental re-indexing, dedup display, export of a single message as `.eml`, PWA/offline support, single-file build.
- **Later:** trigram on the body, text from PDF attachments (pdf.js), `.tbk` support.

## Working agreements
- **Never commit real mail data.** `fixtures/` holds only generated files. Real archives for manual testing live outside the repo; `local-samples/` is gitignored.
- Source files are only ever read, never written.
- Every format or parsing bug gets a regression fixture.
- Make small, reviewable commits per milestone step, and keep the README's dev setup section current.
- Errors: typed error classes in the core. Never assume file data is well-formed.
- Start with **M0**: report the capability spike results, then propose the module structure and the `MailboxReader` interface for review before going on.
