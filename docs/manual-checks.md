# Manual checks

Playwright can't cover these. Run them before a release, in the browsers named. Use a real folder with a few mailboxes, for example a copy of a Thunderbird profile.

The e2e tests replace the native folder dialog with a stub that returns an OPFS directory. Everything else about opening a folder is tested there.

## Chrome and Edge

- [ ] Click `Choose folder`. The real `showDirectoryPicker` dialog opens and the folder opens after you pick it.
- [ ] Cancel the dialog. The start screen stays as it was, with no notice and no remembered entry.
- [ ] Restart the browser, then load the app. Permission is now `prompt`, so the start screen lists the archive. Click `Reopen <name>`. The browser asks for access, and the archive opens after you allow it.
- [ ] Repeat, and deny the permission. The notice reads `Exhumail has no permission to read <name>.`

## Firefox and Safari

- [ ] Open a folder, restart the browser, load the app. The archive is listed with `Choose the folder again.` Click `Reopen <name>`, pick the same folder, and the archive opens with the same `?archive=` id.

## Every browser

- [ ] Drag a real folder onto the start screen. It opens.
- [ ] Drag a single file. The notice reads `Drop a single folder.` and nothing is scanned.
- [ ] Drag two folders. The same notice appears.

## macOS

- [ ] Open a folder whose name contains umlauts, for example `Büro`, with subfolders named the same way. The tree shows the names composed (NFC), not as base letter plus combining mark.
