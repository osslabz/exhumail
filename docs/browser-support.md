# Browser support

Exhumail needs a Web Worker, WebAssembly, and SQLite with FTS5. Persistent storage needs OPFS. This page records what the capability probe (`probe.html`) found in each engine, for the hosted build over `http` and the single-file build opened from `file://`.

## What was run

`npm run probe` builds both flavors and runs `tests/e2e/probe.spec.ts` in Playwright's Chromium, Firefox and WebKit, once per origin. The hosted build is served by `vite preview` on `http://localhost:8088`. The single-file build is opened from `dist-single/probe.html`.

Each run loads `probe.html?phase=1`, which writes a marker to storage. The probe keeps its data in a storage pool of its own, so it runs while Exhumail is open in another tab. It then loads `?phase=2` in the same page and records that report. The spec saves it as `test-results/probe/<engine>-<origin>.json`, and `npm run probe:render` rewrites the table below.

The spec asserts the result of every check per engine and origin. A changed result fails it until `ENGINE_SUPPORT` in `tests/e2e/helpers/engineSupport.ts` is updated. Update this table with it.

Playwright WebKit on Linux is not Safari. Its OPFS failures below do not say anything about Safari.

Not run, so unverified:

- Chrome, Edge and Firefox on macOS and Windows
- Safari on macOS and iOS

## Adding a manual run

Open `probe.html` in the browser (hosted URL or the single-file build). Copy the content of the `probe-json` block into a file named `<engine>-<http|file>.json`, for example `safari-macos-file.json`. Then run:

```
npm run probe:render -- path/to/safari-macos-file.json
```

The table is rebuilt from `test-results/probe/` plus the files you pass. `npm run probe` clears that folder first, so run `npm run probe` and then `npm run probe:render -- <your files>` to keep the manual columns.

For the persistence check, open `probe.html?phase=1` first, then `probe.html?phase=2`, and copy the second report.

## Results

Cells read `yes`, `no` or `error`. The notes under the table hold the detail for every cell that is not `yes`. The table sits between the markers and is overwritten by `npm run probe:render`.

<!-- probe-results:start -->
| Check | chromium file | chromium http | firefox file | firefox http | webkit file | webkit http |
| --- | --- | --- | --- | --- | --- | --- |
| SQLite version | 3.54.1 | 3.54.1 | 3.54.1 | 3.54.1 | 3.54.1 | 3.54.1 |
| CSP violations | 0 | 2 [1] | 0 | 2 [2] | 0 | 1 [3] |
| `worker.module` | yes | yes | yes | yes | yes | yes |
| `worker.blob` | yes | error [4] | yes | error [5] | yes | error [6] |
| `wasm.instantiate` | yes | error [7] | yes | error [8] | yes | error [9] |
| `idb.readWrite` | yes | yes | yes | yes | yes | yes |
| `idb.storeDirectoryHandle` | no [10] | yes | yes | yes | no [11] | no [12] |
| `api.showDirectoryPicker` | yes | yes | no [13] | no [14] | no [15] | no [16] |
| `api.handlePermissions` | yes | yes | no [17] | no [18] | no [19] | no [20] |
| `api.webkitdirectory` | yes | yes | yes | yes | yes | yes |
| `api.webkitGetAsEntry` | yes | yes | yes | yes | yes | yes |
| `opfs.mainThread` | error [21] | yes | yes | yes | error [22] | error [23] |
| `opfs.syncAccessHandle` | error [24] | yes | yes | yes | error [25] | error [26] |
| `sqlite.init` | yes | yes | yes | yes | yes | yes |
| `sqlite.opfsSahpool` | no [27] | yes | yes | yes | no [28] | no [29] |
| `sqlite.fts5Unicode61` | yes | yes | yes | yes | yes | yes |
| `sqlite.fts5Trigram` | yes | yes | yes | yes | yes | yes |
| `sqlite.contentlessDelete` | yes | yes | yes | yes | yes | yes |
| `persist.reload` | no [30] | yes | yes | yes | no [31] | no [32] |
| `storage.persist` | yes | yes | error [33] | error [34] | yes | yes |
| `storage.estimate` | yes | yes | yes | yes | yes | yes |

1. chromium http, CSP violations: worker-src: blob; script-src: wasm-eval
2. firefox http, CSP violations: worker-src: blob; script-src: wasm-eval
3. webkit http, CSP violations: worker-src: blob
4. chromium http, `worker.blob`: Error: worker failed to start
5. firefox http, `worker.blob`: Error: worker failed to start
6. webkit http, `worker.blob`: Error: worker failed to start
7. chromium http, `wasm.instantiate`: CompileError: WebAssembly.instantiate(): Compiling or instantiating WebAssembly module violates the following Content Security policy directive because 'unsafe-eval' is not an allowed source of script in the following Content Security Policy directive: "script-src 'self'".
8. firefox http, `wasm.instantiate`: CompileError: call to WebAssembly.instantiate() blocked by CSP
9. webkit http, `wasm.instantiate`: CompileError: Refused to create a WebAssembly object because 'unsafe-eval' or 'wasm-unsafe-eval' is not an allowed source of script in the following Content Security Policy directive: "script-src 'self'". (evaluating 'WebAssembly.instantiate(s)')
10. chromium file, `idb.storeDirectoryHandle`: not testable: no directory handle available (OPFS unavailable: SecurityError: It was determined that certain files are unsafe for access within a Web application, or that too many calls are being made on file resources.)
11. webkit file, `idb.storeDirectoryHandle`: not testable: no directory handle available (OPFS unavailable: UnknownError: The operation failed for an unknown transient reason (e.g. out of memory).)
12. webkit http, `idb.storeDirectoryHandle`: not testable: no directory handle available (OPFS unavailable: UnknownError: The operation failed for an unknown transient reason (e.g. out of memory).)
13. firefox file, `api.showDirectoryPicker`
14. firefox http, `api.showDirectoryPicker`
15. webkit file, `api.showDirectoryPicker`
16. webkit http, `api.showDirectoryPicker`
17. firefox file, `api.handlePermissions`
18. firefox http, `api.handlePermissions`
19. webkit file, `api.handlePermissions`
20. webkit http, `api.handlePermissions`
21. chromium file, `opfs.mainThread`: SecurityError: It was determined that certain files are unsafe for access within a Web application, or that too many calls are being made on file resources.
22. webkit file, `opfs.mainThread`: UnknownError: The operation failed for an unknown transient reason (e.g. out of memory).
23. webkit http, `opfs.mainThread`: UnknownError: The operation failed for an unknown transient reason (e.g. out of memory).
24. chromium file, `opfs.syncAccessHandle`: SecurityError: It was determined that certain files are unsafe for access within a Web application, or that too many calls are being made on file resources.
25. webkit file, `opfs.syncAccessHandle`: UnknownError: The operation failed for an unknown transient reason (e.g. out of memory).
26. webkit http, `opfs.syncAccessHandle`: UnknownError: The operation failed for an unknown transient reason (e.g. out of memory).
27. chromium file, `sqlite.opfsSahpool`: fell back to memory: SecurityError: It was determined that certain files are unsafe for access within a Web application, or that too many calls are being made on file resources.
28. webkit file, `sqlite.opfsSahpool`: fell back to memory: UnknownError: The operation failed for an unknown transient reason (e.g. out of memory).
29. webkit http, `sqlite.opfsSahpool`: fell back to memory: UnknownError: The operation failed for an unknown transient reason (e.g. out of memory).
30. chromium file, `persist.reload`: phase 2: storage fell back to memory
31. webkit file, `persist.reload`: phase 2: storage fell back to memory
32. webkit http, `persist.reload`: phase 2: storage fell back to memory
33. firefox file, `storage.persist`: timeout after 5000 ms
34. firefox http, `storage.persist`: timeout after 5000 ms
<!-- probe-results:end -->

Reading the table:

- The hosted `worker.blob` and `wasm.instantiate` rows are blocked by our own hosted CSP, not by the browser. The hosted build uses a same-origin worker and instantiates WASM in the worker. The probe tries both on the main thread, where the policy forbids them.
- In the single-file build the `worker.module` row runs an inline classic (iife) worker. The build sets `worker.format: 'iife'` because Chromium cannot start a module blob worker from `file://`.
- The probe collects CSP violations on the main thread only. Violations inside a worker do not show up in the `CSP violations` row. The error text still appears in the detail of the failing check.
- `storage.persist` timed out after 5 s in Firefox. Firefox shows a permission prompt, which nobody answers in an automated run.
- `api.showDirectoryPicker` and `api.handlePermissions` are `no` in Firefox and in the Playwright WebKit build. Directory import there has to use `webkitdirectory`.

## Findings

Storage persists in Chromium and Firefox over `http`. Over `file://`, only Firefox persists.

- Chromium over `http`: everything works, including `opfs-sahpool` and persistence across a reload.
- Chromium from `file://`: the worker, WASM and FTS5 (unicode61, trigram, contentless delete) work. OPFS fails with a `SecurityError`, so SQLite falls back to memory and the data is gone after a reload. IndexedDB works. Storing a directory handle in it was not tested, because the probe uses the OPFS root as stand-in and OPFS is unavailable.
- Firefox, both origins: the worker, WASM, FTS5, `opfs-sahpool` and persistence across a reload work, from `file://` as well. It has no `showDirectoryPicker` or permission API, and `storage.persist` timed out in the automated run (see the notes above). I only tested one file path. I did not check how Firefox scopes OPFS to different `file://` locations.
- Playwright WebKit on Linux, both origins: the worker, WASM and FTS5 work. OPFS fails with an `UnknownError`, also over `http`, so storage is memory only. I can't tell whether real Safari behaves the same.

In Chromium, private and incognito windows keep OPFS in memory, so indexing there is several times slower (1.3 MB/s against 6.3 MB/s on a disk profile at 100k messages, see `benchmarks.md`) and the index is gone when the window closes. Firefox and Safari private windows were not tested.

`tests/e2e/singleFileApp.spec.ts` runs the whole flow from `dist-single/index.html`: index a folder, search, read a message, download an attachment and download the message as `.eml`. It passes in Chromium, Firefox and Playwright WebKit on Linux. Firefox also keeps the index across a reload, and that test is skipped in the other two engines.

WebKit rejects every Blob read inside a worker whose origin is opaque, as it is for a worker started from a `file://` page (`NotReadableError: The I/O read operation failed.`). That covers a picked `File`, a Blob the page posted and a Blob a library makes in the worker; the same reads work on the main thread. WebKit tracks it as https://bugs.webkit.org/show_bug.cgi?id=258443. At start the worker tries to read a one-byte Blob. If that fails, WebKit logs one console error, `Cannot load blob:null/<uuid>.`, and the worker sends every `arrayBuffer()` and `bytes()` read to the main thread, which reads the slice and transfers the bytes back. Every other way to read a Blob (`text()`, `stream()`, `FileReader`, `FileReaderSync`, and `Response`, `Request` and `fetch` with a Blob body or a `blob:` URL) throws an error that names the bug, and the test runs each of them in the real worker. Chromium and Firefox pass the probe and read picked files in the worker, and the test checks that the main thread reads no Blob there. Over `http` the probe passes in all three engines. Indexing `fixtures/reader-cases` (three files, 1204 messages) took about 1.3 times as long from `file://` in Playwright WebKit, with the relay, as over `http`: medians of 11.3 s and 8.6 s in the latest run (three runs each, on a busy machine), 5.0 s and 3.9 s in an earlier one. I did not run it in Safari.

The single-file build is viable as a way to run the app. SQLite and FTS5 work in all three engines. It persists the index only in Firefox. In Chromium, and in WebKit as far as this run shows, the user would have to re-index the archive each session.

## Offline

The hosted build registers a service worker that precaches the app files. `probe.html` and its scripts are left out and always load from the network. `tests/e2e/pwa.spec.ts` runs over `http` only, because the single-file build has no service worker. The engines are Playwright's Chromium, Firefox and WebKit, not the browsers on macOS and Windows.

| Check | Chromium | Firefox | WebKit |
| --- | --- | --- | --- |
| Starts offline after the first visit, opens an archive | ran | ran | ran |
| Reopens a `#archive=` URL offline | ran | ran | ran |
| Caches app files only | ran | ran | ran |
| Opens `probe.html?phase=1` and `probe?phase=1` while the service worker controls the site | ran | ran | ran |
| Works offline under `/exhumail/` | ran | ran | ran |
| Installable | ran | skipped | skipped |
| Update flow (`Reload`, old version served while an update waits) | ran | ran | ran |
| `Reload` in one of two tabs leaves the other tab running | ran | ran | ran |

Only installability is scoped to Chromium, because it reads Chromium's DevTools protocol. The update tests serve their own copy of `dist/`, because Playwright cannot route the browser's update check of `sw.js`. Playwright's engines are not the shipped browsers, so `docs/manual-checks.md` keeps the offline and update checks for Firefox and Safari. Installing is only checked by the installability audit, never by installing.

## CSP

Each build carries one `<meta http-equiv="Content-Security-Policy">`. A source was added only after a recorded violation. The exact policies are in `build/cspPolicies.ts`.

The hosted build ships this policy:

```
default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'; img-src 'self' data: http: https:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'
```

The app page itself needed nothing beyond the base policy, with `img-src 'self' data:` and `style-src 'self'`. Its worker is a same-origin file, and a meta tag does not apply a CSP to a worker.

Both builds also allow what the message frame needs. The reader renders mail HTML in a `srcdoc` iframe, and a `srcdoc` document inherits the policy of the app page:

- `img-src ... http: https:` in both builds: remote images, once the user opts in for a message. The sanitizer holds them back until then. The frame's own CSP meta (`default-src 'none'; img-src data:; ...`) is a second layer that the app does not rely on. A meta policy can only narrow the inherited one, so the app policy has to permit them.
- `style-src 'unsafe-inline'` in the hosted build (the single build had it): mail uses `<style>` blocks and `style` attributes, and without it all three engines drop them in the frame.

No `frame-src` source was needed. A `srcdoc` frame is governed by `default-src` and rendered without a `frame-src` or `child-src` report in both builds in Chromium, Firefox and WebKit.

The frame also sets `x-dns-prefetch-control` to off, which takes effect where the browser offers that control, and the sanitizer drops resource hints (`dns-prefetch`, `preconnect`, `prefetch`, `prerender`).

The single-file build needed these additions, because everything is inlined:

- `script-src 'unsafe-inline'`: the app script is inlined in the HTML.
- `worker-src blob:`: the worker is inlined and started from a blob.
- `connect-src data:`: the SQLite WASM is inlined and fetched from a `data:` URL.
- `script-src 'wasm-unsafe-eval'`: a blob worker inherits the page policy, and compiling WASM was blocked without it.

The single build drops the package's unused `sqlite3-worker1` worker, which the package's main entry references through `new URL`. The WASM is inlined through Vite's rewrite of the package's own `new URL("sqlite3.wasm", import.meta.url)`. The build does not use Emscripten's `locateFile`, which upstream calls unsupported (https://github.com/sqlite/sqlite-wasm/issues/120).

## Message frame

`tests/e2e/messageFrameCsp.spec.ts` injects `<iframe sandbox="allow-popups allow-popups-to-escape-sandbox" srcdoc=...>` built by `messageDocument` into the app page. Run against the policies before the change, the style test and the opt-in test failed in every engine over `http`, and the opt-in test also in Chromium over `file://`. After the change all pass.

| Engine | Origin | Inline styles | Data images | Remote image blocked by default | Remote image after opt-in |
| --- | --- | --- | --- | --- | --- |
| chromium | hosted (http) | yes | yes | yes | yes |
| chromium | single (file) | yes | yes | yes | yes |
| firefox | hosted (http) | yes | yes | yes | yes |
| firefox | single (file) | yes | yes | yes | yes |
| webkit | hosted (http) | yes | yes | yes | yes |
| webkit | single (file) | yes | yes | yes | yes |

Remote `<link>` stylesheets, `@import` and `@font-face` fonts stay blocked after the opt-in in every row.

- A violation inside the frame (the blocked remote image) is reported in the console of each engine, but `securitypolicyviolation` does not reach a listener on the app document. `collectCspViolations` therefore stays empty for a frame that blocks something, and cannot be used to detect blocked mail content.
- Playwright reads the DOM of the sandboxed frame without `allow-same-origin` in all three engines (`frameLocator`, `toHaveCSS`, `evaluate`).
- The sanitizer is what guards remote content before the opt-in. The frame's `<meta>` CSP is a second layer that the app does not rely on.
