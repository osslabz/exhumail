# Manual checks

Playwright can't cover these. Run them before a release, in the browsers named. Use a real folder with a few mailboxes, for example a copy of a Thunderbird profile.

## What the e2e tests stand in for

Playwright can't drive a native dialog or break a browser on demand, so the e2e tests stand in for those parts. Everything else runs the real app in the real engine. Specs live in `tests/e2e/`, helpers in `tests/e2e/helpers/`.

- Folder picker (`stubDirectoryPicker`): an OPFS directory handle in place of the native dialog, in Chromium over `http`; the variants run where noted. Used in `accessibility`, `indexing`, `indexOnly`, `privacy`, `reader`, `rememberedArchives` and `theBatTree`. Its variants: a picker that rejects with `SecurityError` or `AbortError` for a denied or cancelled dialog (`indexOnly`, in the projects that keep the index), `showDirectoryPicker` removed for a browser without the dialog (`rememberedArchives`, in the projects that keep the index in memory), and `FileSystemHandle.prototype.requestPermission` answering `denied` for a declined prompt (`rememberedArchives`, in Chromium over `http`). It cannot prove the real dialog, the real prompt, permission after a browser restart, or a handle to a folder on disk.
- File chooser: `setInputFiles` sets the picked folder on the file input directly, wherever a spec opens a folder through the file input. It cannot prove the native chooser.
- Failed loads: `page.route` aborts the SQLite WASM or the worker script (`app`, `accessibility`). It cannot prove a worker that crashes later, from lack of memory or a killed process, or a partial load.
- Throwing storage: an init script makes `indexedDB.open` throw (`rememberedArchives`) or `localStorage` throw (`layout`). It cannot prove a browser setting or private mode that disables storage.
- Fake remote server (`routeRemoteContent`): every request to `remote.exhumail.test` gets a 1×1 PNG, empty CSS or an empty answer. It cannot prove real servers, redirects, slow hosts, or resource hints, which `page.route` does not see.
- Synthetic drops (`dropFileOn`): scripted `dragover` and `drop` events with one file (`openFolder`, `startPage`). It cannot prove an OS drag of a folder, or `dropEffect` in Chromium and WebKit.
- A deploy (`serveDistCopy`): a copy of `dist/` on its own port whose `sw.js` bytes change (`pwa`, `accessibility`). It cannot prove a new build with new asset hashes, or the host's caching.
- Browser settings: a fixed clock (`page.clock.setFixedTime`), a held clock that runs the app's timers on demand (`page.clock.install`, `pauseAt`, `runFor` and `fastForward` in `keyboard`, `messageList`, `narrowLayout` and `tooltip`), time zone, locale, viewport, color scheme, offline mode (`context.setOffline` in `pwa`), `bypassCSP` in `sanitizerInBrowser` (it measures the sanitizer without the frame policy), and the installability audit through Chromium's DevTools protocol (`pwa`). The held clock cannot prove timer timing on a busy machine, and the audit cannot prove an install.
- Test harnesses: `injectMessageFrame` builds the message frame with the app's own `messageDocument` and sandbox and adds it to the page outside the reader (`messageFrameCsp`, `sanitizerInBrowser`). It cannot prove how the reader wires up its frame. `sanitizerInBrowser` loads the app's sanitizer, built into one script for the test, with `page.addScriptTag`, so it cannot prove the bundle the app ships. `layout` seeds a malformed stored layout before the page loads; that is test input, like a fixture.
- Observers, listed so nothing is hidden: the folder access recorder (`recordFolderAccess`), the call counters patched on `StorageManager.prototype` for `estimate` and `persist` (`indexing`), the counters of `Blob.prototype.arrayBuffer` (`singleFileApp`), `URL.createObjectURL` and `DOMParser` parses (`reader`), `MutationObserver`s, the CSP violation collector (`collectCspViolations`), and request and response listeners. Each calls through and changes nothing. The collector's own test adds one inline script so the policy has something to block (`app`).

## Chrome and Edge

- [ ] Click `Open folder`. The real `showDirectoryPicker` dialog opens and the folder opens after you pick it.
- [ ] Cancel the dialog. The start screen stays as it was, with no notice and no remembered entry.
- [ ] Restart the browser, then load the app. Permission is now `prompt`, so the start screen lists the archive. Click `Reopen <name>`. The browser asks for access, and the archive opens after you allow it.
- [ ] Repeat, and deny the permission. The archive opens from its index and says `Exhumail has no permission to read <name>.` Click `Open folder again`, allow, and the messages open.

## Firefox and Safari

- [ ] Load the app. The start screen says that this browser forgets the folder between visits.
- [ ] Firefox: open a folder, restart the browser, load the app. The archive is listed with `Lists messages from the index. Open the folder again to read them.` Click `Reopen <name>`. The list shows subject, sender and date from the index. Click `Open folder again`, pick the same folder, and the messages open under the same `#archive=` id.
- [ ] Safari: open a folder, restart the browser, load the app. If the archive is listed with `Choose the folder again.`, click `Reopen <name>`, pick the same folder, and the archive opens with the same `#archive=` id. If it is listed as in Firefox, Safari kept the index, so run the Firefox check instead.

## Every browser

- [ ] Drag a real folder onto the start screen. It opens.
- [ ] Drag a single file. The notice reads `Drop one folder. Exhumail opens the folder that holds your mail.` and nothing is scanned.
- [ ] Drag two folders. The same notice appears.
- [ ] Drag a folder beside the drop card, onto an open archive, then onto an open message. The tab stays on the app and nothing opens.

## Single-file build, Safari

- [ ] Open `dist-single/index.html` from disk, pick `fixtures/reader-cases` and index it. Search, open a message and download its `.eml`.
- [ ] Do the same with the folder dropped onto the start screen.

## Reader, every browser

- [ ] Open a real folder and read an HTML mail.
- [ ] Click `Load remote images`. The images load.
- [ ] Click an attachment. The browser's save flow starts and nothing opens inline.
- [ ] Firefox: answer the persistent-storage prompt once with allow and once with deny. Indexing finishes either way.
- [ ] Once the browser grants persistent storage, for example after allowing Firefox's prompt, the storage usage in the status bar ends with `(persistent)`. No e2e test reaches the granted state; a unit test covers the text.
- [ ] Safari: repeat the reader checks above.

## Offline and updates, every browser

Run these against a hosted build, not the dev server. Playwright's Firefox and WebKit run the offline, sub-path and update checks too, but its WebKit is not Safari.

- [ ] Chrome, Edge, Safari: install the app from the browser's menu, turn the network off, start the installed app. It starts and opens an archive.
- [ ] Firefox, Safari: start offline by hand. Visit the app, reload once, go offline and reload. Then open a folder and read a message. Repeat under a subpath such as `/exhumail/`.
- [ ] Firefox, Safari: with a tab open, deploy a changed build and check for updates. `A new version of Exhumail is available.` shows above the page and nothing else changes. Open a message first. After `Reload` the new version runs. While offline with the notice showing, search and open a message.
- [ ] Do the previous check while an index runs. The run goes on until you click `Reload`. After `Reload` the app starts and the archive opens again, with no `already open in another tab` message.
- [ ] Open the app in two tabs, deploy a new build and click `Reload` in one. The other tab does not reload and keeps its notice and any running index. `Reload` in it then reloads that tab. Neither shows `Exhumail is already open in another tab.` for good.
- [ ] Firefox private window: registering may fail. The app still works online and the console shows one warning, `Offline support is unavailable:`.

## Storage quota

- [ ] With the browser's storage quota nearly full, indexing shows `The index could not be saved: <reason>. Free some disk space, then resume indexing.` `Resume indexing` continues once space is free.

## Interface, every browser

- [ ] `/` and Cmd+K (Mac) or Ctrl+K focus the search box, and the browser's own shortcut does not open.
- [ ] Drag both splitters. They follow the pointer directly, and the sizes survive a reload.
- [ ] Switch the OS to dark mode. The app follows live, and HTML mails stay light.
- [ ] Run an advanced search round trip with a real query: fill the form, close the panel, reopen it, and the fields and the search box agree.
- [ ] Use Tab, `j`, `k`, Enter, Esc and `?` with the keyboard only.

## macOS

- [ ] Open a folder whose name contains umlauts, for example `Büro`, with subfolders named the same way. The tree shows the names composed (NFC), not as base letter plus combining mark.

## Indexing states that need a broken environment

The e2e tests cannot produce these in a real browser without test hooks in product code. The logic behind them has unit tests.

- [ ] Newer schema: open an archive, then raise the `schema_version` row of the `meta` table in its index database above the supported version. Open the archive again. The status bar shows `This index was written by a newer version of Exhumail.` and no indexing starts.
- [ ] Write failed: index a large archive on a volume with little free space (or in a profile with a small storage quota). The status bar shows `The index could not be saved: <reason>. Free some disk space, then resume indexing.` with `Resume indexing`. After freeing space, `Resume indexing` finishes the run.
