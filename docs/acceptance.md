# Real-archive acceptance

A local check that runs the app on a real mail archive and compares what it indexes with an independent count. It never runs in CI and never uploads anything. The spec is `tests/acceptance/real-archive.spec.ts`.

## Running it

```sh
EXHUMAIL_ARCHIVE=/absolute/path/to/folder \
EXHUMAIL_ACCEPTANCE_LABEL=my-archive \
npm run acceptance
npm run acceptance:render
```

`EXHUMAIL_ACCEPTANCE_LABEL` matches `[a-z0-9-]+`. Use a neutral label, not the folder name. Without `EXHUMAIL_ARCHIVE` the `acceptance` project does not exist, so `npx playwright test` never picks it up.

The spec runs in hosted Chromium. It writes `acceptance-results/<label>.json` (git-ignored). `acceptance:render` rewrites the table between the markers in `acceptance-results/acceptance.md`, which Git also ignores, and creates the file if it is missing. A run that gets through the reopen writes the JSON before its checks, which all report, so the numbers are there when a check fails. A run that stops earlier writes nothing. `<label>.mismatches.json` lists the folder paths that disagree with the oracle and the folders that are not complete. It is for local debugging only.

Only counts, timings and error classes are recorded. Subjects, addresses, bodies and file or folder names never go into a result, a log line or a report. Traces, screenshots and videos are off. While `EXHUMAIL_ARCHIVE` is set, Playwright writes no HTML report, even with `CI` set, since the report would copy the page text of a failed run. `npm run acceptance` gives Playwright its own output folder, `test-results/acceptance/`, and deletes it and any `playwright-report/` after every run, pass or fail, because Playwright's `error-context.md` can hold message text and the browser profile, which holds the indexed mail, lives there. The bench and probe results elsewhere in `test-results/` stay. The run prints the profile path when it starts. Playwright runs under a supervisor in its own process group, which stops it with `SIGINT`, the one signal on which it stops its servers and the browser, and then clears both directories. That happens on Ctrl+C, `SIGTERM`, `SIGHUP` or `SIGQUIT` to `npm run acceptance`, its process group or the supervisor, and on a `SIGKILL` of the script or its group too, since the supervisor notices that the script is gone. Only a `SIGKILL` of the supervisor, or any signal but `SIGINT` sent straight to Playwright, can leave Playwright, its servers or `test-results/acceptance/` behind: stop what is left with `pkill -INT -f 'playwright test --project=acceptance'`, then delete `test-results/acceptance/`.

## What it checks

1. The oracle reads the archive before the app opens it.
2. The folder is opened through `folder-input`. The spec records the scan time and waits for `Index complete.` without a timeout. A folder without an archive, a start notice, a canceled run or an index error ends the run at once with a message that names the class only. Every 30 seconds it prints the counts of the progress text, such as `3 of 12 mailboxes, 840 messages, 1.2 GB of 13.0 GB`, and never the folder the text names.
3. The mailbox count of the scan summary equals the oracle's. The index details are read twice, with `Show deleted` off and on. Every folder is `complete`, and each folder's message count equals the oracle's count for the same NFC folder path. A folder on one side only counts as a mismatch. The result records both sides' totals of distinct messages, with deleted messages hidden and shown, and none for the oracle while a The Bat! base it cannot follow exists. Where the oracle has totals, they must equal the app's. A mismatch counts only when it lasts five seconds. A folder holding a The Bat! base whose records the oracle cannot follow has no oracle count and is listed as `withoutOracle`. With deleted messages shown, so is a folder holding a deleted message without a live copy the oracle has read, as long as such a base exists.
4. With `Show deleted` on, the spec opens the rows at index 0, n/2 and n-1 of every folder that has messages, and the Source view of each folder's first row. It classifies reader errors as `read`, `parse`, `not-found`, `stale` or `files-unavailable`. Any error fails the run.
5. Page errors and CSP violations are counted. Neither may occur.
6. With `Show deleted` off, the spec runs five operator-only queries (`has:attachment`, `is:unread`, `is:flagged`, `after:2010`, `-has:attachment`). None may show an error or a warning. It then checks that the advanced search produces the same query and count, that the date sort is ordered, that `j` moves five rows, that `End` reaches the last row inside the list, and that axe finds no violations outside the message frame.

7. During the sample, every opened row that the list marks `n copies` counts as a copy check. The reader must show `n` copy buttons and a heading whose numbers match them: the copies and the distinct folders among them. Any disagreement fails the run.
8. The spec closes the archive, opens the same folder again through `folder-input` and waits for `Index complete.`, ending the run the same way on any other outcome. It asserts that the archive id is the same and that `index-progress` showed no progress text beyond `Indexing…`. Every such text names a mailbox the run reads, so an unchanged archive reads nothing. The seconds until `Index complete.` and the number of distinct progress texts are recorded.
9. Last, it closes the archive and removes it, so the profile's pool holds no index of the archive. Nothing under the archive folder is touched.

Timings of row open, folder open and row scroll are recorded as 50th and 95th percentiles. Scan, index and reopen are single values. None has a threshold.

## The oracle

`tests/acceptance/oracle.ts` is plain Node and imports nothing from `src/` or `scripts/`, so a disagreement with the app is a finding. It applies the spec's rules itself:

- It skips the same directory names as the app, and only when they sit beside a `prefs.js`, the root of a Thunderbird or Postbox profile. Every other directory is walked.
- A zero-length file with a sibling `<name>.msf` is an empty mbox. Nothing is read from an empty file.
- Every other file is classified from at most its first 1024 bytes, credential stores such as `logins.json` and `*.sqlite` included: mbox if the first line is a separator, The Bat! base if it starts with `20 06 79 19 08 0c`, the signature and the file header length `0x0c08`.
- A separator line is `From ` alone, or `From <token>`, a weekday, a month, a day and a time with optional seconds, followed by a space or the end of the line.
- An mbox is streamed in chunks and split at its separator lines. A bare `From ` line starts a message only when a header line follows it.
- A The Bat! base is read record by record from offset `0x0c08`. A record starts with `21 09 70 19` and holds its header length at offset 4 and its message length at offset 36, both little-endian. It must end where the next record starts or at the end of the file. Any other layout leaves the base without messages.
- A message is deleted when bit `0x0008` of its `X-Mozilla-Status` header is set, or bit `0x0001` of the The Bat! status at record offset 20.
- Two copies are the same message when their texts match once mboxrd escaping is undone in an mbox, the `Status`, `X-Status`, `X-Keywords`, `X-UID`, `X-UIDL`, `X-Account-Key` and `X-Mozilla-*` header fields in the header block are left out, a CR before LF is dropped, and trailing spaces and tabs are cut from each line and trailing white space from the end. The oracle compares SHA-256 digests of that text.
- An mbox file is a folder of its own. A The Bat! base belongs to the folder of its directory. A directory `<name>.sbd` stands for the folder `<name>`.
- A folder counts the distinct messages with a live copy in it. With deleted messages shown, a deleted copy adds its message as well when no copy of it is live.

## Why a persistent profile

Playwright's default context is incognito-like, and Chromium keeps OPFS in memory there. `docs/benchmarks.md` measured 1.3 MB/s there against 6.3 MB/s on a disk profile. A 13 GB archive would index into RAM, take about five times as long and could exhaust memory. The spec therefore opens `chromium.launchPersistentContext` on a temporary profile directory, which it removes afterwards.
