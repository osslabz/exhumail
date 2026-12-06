# Manual checks

Playwright can't cover these. Run them before a release, in the browsers named. Use a real folder with a few mailboxes, for example a copy of a Thunderbird profile.

The e2e tests replace the native folder dialog with a stub that returns an OPFS directory. Everything else about opening a folder is tested there.

## Chrome and Edge

- [ ] Click `Open folder`. The real `showDirectoryPicker` dialog opens and the folder opens after you pick it.
- [ ] Cancel the dialog. The start screen stays as it was, with no notice and no remembered entry.
- [ ] Restart the browser, then load the app. Permission is now `prompt`, so the start screen lists the archive. Click `Reopen <name>`. The browser asks for access, and the archive opens after you allow it.
- [ ] Repeat, and deny the permission. The archive opens from its index and says `Exhumail has no permission to read <name>.` Click `Open folder again`, allow, and the messages open.

## Firefox and Safari

- [ ] Open a folder, restart the browser, load the app. The archive is listed with `Choose the folder again.` Click `Reopen <name>`, pick the same folder, and the archive opens with the same `#archive=` id.

## Every browser

- [ ] Drag a real folder onto the start screen. It opens.
- [ ] Drag a single file. The notice reads `Drop a single folder.` and nothing is scanned.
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
