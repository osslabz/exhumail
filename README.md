<img src="public/icon.svg" alt="Exhumail" width="96">

# Exhumail

[![License](https://img.shields.io/github/license/osslabz/exhumail)](LICENSE)
[![Build](https://img.shields.io/github/actions/workflow/status/osslabz/exhumail/ci.yml?branch=main&label=build&logo=git)](https://github.com/osslabz/exhumail/actions/workflows/ci.yml)

Exhumail opens old email archives in the browser and makes them searchable: mbox files and The Bat! `.tbb` bases. Pick a folder, wait for the index, then browse the folders, search and read.

![Exhumail with a folder tree, a message list and an open message](docs/images/archive-view.png)

## Privacy

- Everything runs in the browser. No mail, index or search term leaves your machine.
- Exhumail only reads your files. It never writes to the archive folder.
- Remote images in a message stay blocked until you click `Load remote images` for that message.
- The service worker caches the app files only. Mail and the index stay on your machine.

## Supported archives

- mbox files, as written by Thunderbird and Postbox. Other mbox files open too, but only these were tested.
- mbox files are read as mboxrd: a body line that starts with `>From ` loses one `>`. A mailbox written without this escaping, such as the offline copy of an IMAP folder, shows a quoted `>From ` line as `From `.
- The Bat! `.tbb` message bases.
- Not supported: `.tbk` and `.ebb` backups and PST files.

Mailboxes are found by content, not by extension, so you can pick a whole profile folder.

## Use it

Open https://osslabz.github.io/exhumail/ and pick the folder with the folder dialog, or drop it onto the start screen.

- Search takes plain words, `"phrases"`, `prefix*`, `OR` and `-` to leave a term out. The operators are `from:`, `to:`, `cc:`, `subject:`, `folder:` (or `in:`), `has:attachment`, `is:unread`, `is:flagged`, `is:deleted`, and `before:` and `after:` with a year, a month (`2015-06`) or a day. Parentheses do not group terms. A term the search cannot use shows a warning under the box, for example an unmatched parenthesis or a folder that does not exist.
- The button next to the search box opens a form for sender, recipient, subject, words, dates, folder and flags.
- Click the `From`, `Subject` or `Date` header to sort by it. While the search has words, `Relevance` puts the best matches first.
- A message that sits in several folders or files is listed once and marked with its number of copies, such as `2 copies`. The reader names every folder it is in.
- `Download message` saves the open message as an `.eml` file.
- `?` lists the keyboard shortcuts. In the folder tree, typing the first letters of a folder selects it.
- In a window narrower than 1000 px, one pane shows at a time. A button in the top bar leads back to the messages or the folders.
- Opened archives are remembered. On the start screen, `Reopen` brings one back and `Remove` deletes its index and forgets the folder in this browser. The mail files are never touched.

![Search with the advanced search panel open](docs/images/search.png)

![Start screen before the first archive is opened](docs/images/start-screen.png)

### Browsers

Chrome and Edge keep access to the folder, so a remembered archive reopens with one click. If the folder has moved or access is denied, the archive opens from its index, and `Open folder again` connects the folder at its new place. Firefox and Safari have no folder permission API, so the start screen says that you pick the folder again on each visit. Firefox and Chromium keep the index between visits; elsewhere indexing runs again. Where the index is kept but the folder is not, `Reopen` lists subject, sender and date from the index, and `Open folder again` connects the folder to read the messages. Where neither is kept, `Reopen` asks for the folder. [docs/browser-support.md](docs/browser-support.md) lists what was tested in each engine.

### Install and offline

After the first visit the hosted app starts without a network connection, and Chromium offers to install it as an app. When a new version is ready, the page shows a notice with a Reload button.

### Single file

`npm run build:single` writes `dist-single/index.html`. Copy that one file anywhere and open it from disk, with no server and no network.

It works in Chromium, Firefox and Playwright's WebKit. It has no service worker and cannot be installed. The index persists only in Firefox; in Chromium and WebKit it lives in memory, so indexing runs again each time the page loads. WebKit cannot read a file inside a worker started from `file://`, so there the main thread reads picked files and passes the bytes on.

## Development

Needs Node 24 or newer (CI runs the version in `.nvmrc`). Install with `npm ci`.

| Script                      | What it does                                                                                   |
| --------------------------- | ---------------------------------------------------------------------------------------------- |
| `npm run dev`               | Dev server on port 8087                                                                        |
| `npm run build`             | Hosted build into `dist/`                                                                      |
| `npm run build:single`      | Single-file build into `dist-single/`                                                          |
| `npm run preview`           | Serves `dist/` on port 8088 and fails if it is taken                                           |
| `npm run lint`              | ESLint                                                                                         |
| `npm run format`            | Prettier, writing the files                                                                    |
| `npm run format:check`      | Prettier, checking only                                                                        |
| `npm run typecheck`         | `svelte-check`, then `tsc -p src/core` and `tsc -p src/worker` (neither has DOM types)         |
| `npm test`                  | Unit tests with Vitest                                                                         |
| `npm run test:coverage`     | Unit tests with coverage; fails below the thresholds in `vitest.config.ts`                     |
| `npm run test:e2e`          | Browser tests with Playwright                                                                  |
| `npm run probe`             | Builds both flavors, runs the capability probe, updates the table in `docs/browser-support.md` |
| `npm run probe:render`      | Rewrites that table from `test-results/probe/` and any files you pass                          |
| `npm run bench`             | Measures indexing and search on a generated archive; no number fails it                        |
| `npm run acceptance`        | Local only. Runs the real-archive acceptance against `EXHUMAIL_ARCHIVE`; never in CI           |
| `npm run acceptance:render` | Local only. Rewrites the results table from `acceptance-results/`                              |
| `npm run screenshots`       | Needs `npm run build`. Rewrites the images in `docs/images/` from `fixtures/reader-cases`      |
| `npm run fixtures`          | Regenerates the synthetic archive trees under `fixtures/` (byte-identical on every run)        |
| `npm run icons`             | Regenerates the PNG icons in `public/` from `public/icon.svg`                                  |

`fixtures/` is generated and committed. The committed files must match the generator, and a unit test checks it. `thebat-cases` holds intact and corrupt The Bat! bases for the reader tests. `reader-cases` holds the messages the reader and list tests open.

Checks that no automated test covers are listed in [docs/manual-checks.md](docs/manual-checks.md). The real-archive acceptance is described in [docs/acceptance.md](docs/acceptance.md).

The e2e tests serve `dist/` under `/exhumail/` on port 8086 (`scripts/serve-subpath.ts`), so keep that port free.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the setup and the rules for contributions.

## Opening a folder

What Exhumail does with a picked folder:

- Mailboxes are found by content: the first 1 KB of every non-empty file decides whether it is mbox or The Bat! `.tbb`, whatever the file is called. An empty file is not read. It counts as an empty mbox only when its summary file, the same name with `.msf` added, sits beside it. Directories such as `cache2`, `extensions` and `storage` are not entered when they sit beside a `prefs.js`, the root of a Thunderbird or Postbox profile. Every other directory is.
- A folder that holds only `.tbi` index files has no mailboxes. It is skipped and counted in the scan summary.
- An archive is identified by the name of its root folder, for example `#archive=mail` in the address. When both were picked with the folder dialog in Chrome or Edge, Exhumail knows whether it is the same folder, and a different one gets a suffix (`mail-2`). Otherwise a folder with a remembered name is that archive as long as it still holds the largest mailboxes Exhumail saw there, none of them smaller. If it doesn't, Exhumail asks whether to update that archive from the folder or keep both, and keeping both also gives the new one a suffix. Inside an archive, `Open folder` and `Open folder again` compare a folder with the archive's name by its mailboxes and ask before using one that doesn't match.
- Archives are remembered in IndexedDB. If IndexedDB fails, the folder still opens and nothing is remembered.
- If the app is already open in another tab, it shows "Exhumail is already open in another tab." with a `Try again` button. The storage pool allows one tab at a time.
- When the index has to live in memory and the mailboxes add up to more than 1 GB, the app warns before going on.

## License

Apache-2.0. Third-party components are listed in [NOTICE](NOTICE).
