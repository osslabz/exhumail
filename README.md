# Exhumail

Open, browse and search old email archives (mbox, The Bat! `.tbb`) in the browser. Everything runs locally; no data leaves the machine, and source files are never modified.

Work in progress. See [docs/briefing.md](docs/briefing.md) for scope and roadmap.

## Development

Needs Node 24 or newer (CI runs the version in `.nvmrc`). Install with `npm ci`.

| Script                      | What it does                                                                                   |
| --------------------------- | ---------------------------------------------------------------------------------------------- |
| `npm run dev`               | Dev server on port 8087                                                                        |
| `npm run build`             | Hosted build into `dist/`                                                                      |
| `npm run build:single`      | Single-file build into `dist-single/`                                                          |
| `npm run preview`           | Serves `dist/` on port 8088 and fails if it is taken                                           |
| `npm run lint`              | ESLint                                                                                         |
| `npm run format`            | Prettier                                                                                       |
| `npm run typecheck`         | `svelte-check`, then `tsc -p src/core` (core has no DOM types)                                 |
| `npm test`                  | Unit tests with Vitest                                                                         |
| `npm run test:e2e`          | Browser tests with Playwright                                                                  |
| `npm run probe`             | Builds both flavors, runs the capability probe, updates the table in `docs/browser-support.md` |
| `npm run probe:render`      | Rewrites that table from `test-results/probe/` and any files you pass                          |
| `npm run bench`             | Benchmarks indexing and search on a generated archive; not part of `npm test`                  |
| `npm run acceptance`        | Local only. Runs the real-archive acceptance against `EXHUMAIL_ARCHIVE`; never in CI           |
| `npm run acceptance:render` | Local only. Rewrites the results table from `acceptance-results/`                              |
| `npm run fixtures`          | Regenerates the synthetic archive trees under `fixtures/` (byte-identical on every run)        |

`fixtures/` is generated and committed. The committed files must match the generator, and a unit test checks it. `thebat-cases` holds intact and corrupt The Bat! bases for the reader tests. `reader-cases` holds the messages the reader and list tests open.

Checks that no automated test covers are listed in [docs/manual-checks.md](docs/manual-checks.md). The real-archive acceptance is described in [docs/acceptance.md](docs/acceptance.md).

Port 8086 is reserved for a local server that serves `dist/` under a subpath.

## Single-file build

`npm run build:single` writes `dist-single/index.html`. Copy that one file anywhere and open it from disk, with no server.

It works in Chromium, Firefox and Playwright's WebKit on Linux. The index only persists in Firefox. In Chromium and WebKit it lives in memory, so indexing runs again each time the page loads. WebKit cannot read a Blob inside a worker started from `file://`, so there the app reads picked files on the main thread and passes the bytes to the worker. It needs no network, and it has no service worker and cannot be installed. Details are in [docs/browser-support.md](docs/browser-support.md).

## Install and offline

The hosted app is at https://osslabz.github.io/exhumail/. After the first visit it starts without a network connection. Installability is audited in Chromium. The offline start is tested in Chromium, Firefox and WebKit. Installing by hand and offline use in the installed app have not been checked yet.

The service worker caches the app files only. Mail and the index stay on your machine. When a new version is ready, the page shows a notice with a Reload button.

## Opening a folder

Pick a folder with the folder dialog or drop it onto the start screen. Exhumail only reads it.

- Mailboxes are found by content: the first bytes of each file decide whether it is mbox or The Bat! `.tbb`. File extensions are only used to skip files that are known not to be mailboxes (`.msf`, `.json`, `.sqlite` and similar), and directories such as `cache2` and `extensions` are not entered.
- A folder that holds only `.tbi` index files has no mailboxes. It is skipped and counted in the scan summary.
- An archive is identified by the name of its root folder, for example `?archive=mail`. A different folder with the same name gets a suffix (`mail-2`).
- Archives are remembered in IndexedDB. If IndexedDB fails, the folder still opens and nothing is remembered.
- `Remove` on the start screen deletes an archive's index and forgets its folder in this browser. The mail files are never touched.
- If the app is already open in another tab, it shows "Exhumail is already open in another tab." The storage pool allows one tab at a time.
- When the index has to live in memory and the mailboxes add up to more than 1 GB, the app warns before going on.

## License

Apache-2.0
