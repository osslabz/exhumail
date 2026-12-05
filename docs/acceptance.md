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

The spec runs in hosted Chromium. It writes `acceptance-results/<label>.json` (git-ignored). `acceptance:render` rewrites the table between the markers in `acceptance-results/acceptance.md`, which Git also ignores, and creates the file if it is missing. A failed run still writes the JSON, so the numbers are there when an assertion fails. `<label>.mismatches.json` lists the paths that disagree with the oracle. It is for local debugging only.

Only counts, timings and error classes are recorded. Subjects, addresses, bodies and file or folder names never go into a result, a log line or a report. Traces, screenshots and videos are off. `npm run acceptance` deletes `test-results/` itself after every run, pass or fail, because Playwright's `error-context.md` can hold message text and the browser profile, which holds the indexed mail, lives there. The run prints the profile path when it starts. After a killed run, delete `test-results/` by hand or start the next run, which clears it.

## What it checks

1. The oracle counts the archive before the app opens it.
2. The folder is opened through `folder-input`. The spec records the scan time and waits for `Index complete.` without a timeout, printing the progress counts every 30 seconds.
3. Index details: every source is `complete`, and each source's message count equals the oracle's count for the same NFC path. A pair that exists on one side only counts as a mismatch. A The Bat! base without exactly one `.tbi` next to it has no oracle count and is listed as `withoutOracle`.
4. With `Show deleted` on, the spec opens the rows at index 0, n/2 and n-1 of every folder that has messages, and the Source view of each folder's first row. It classifies reader errors as `read`, `parse`, `not-found`, `stale` or `files-unavailable`. Any error fails the run.
5. Page errors and CSP violations are counted. Neither may occur.
6. With `Show deleted` off, the spec runs five operator-only queries (`has:attachment`, `is:unread`, `is:flagged`, `after:2010`, `-has:attachment`). None may show an error or a warning. It then checks that the advanced search produces the same query and count, that the date sort is ordered, that `j` moves five rows, that `End` reaches the last row inside the list, and that axe finds no violations outside the message frame.

7. During the sample, every opened row that the list marks `×n` counts as a copy check. The reader must show `n` copy buttons and a heading whose numbers match them: the copies and the distinct folders among them. Any disagreement fails the run.
8. The spec closes the archive, opens the same folder again through `folder-input` and waits for `Index complete.`. It asserts that the archive id is the same and that `index-progress` never reported a mailbox to read, so an unchanged archive reads nothing. The seconds until `Index complete.` are recorded.
9. Last, it closes the archive and removes it, so the profile's pool holds no index of the archive. Nothing under the archive folder is touched.

Timings of row open, folder open and row scroll are recorded as 50th and 95th percentiles. Scan, index and reopen are single values. None has a threshold.

## The oracle

`tests/acceptance/oracle.ts` is plain Node and imports nothing from `src/` or `scripts/`, so a disagreement with the app is a finding. It applies the spec's rules itself:

- It skips the same directory names as the app, and only when they sit beside a `prefs.js`, the root of a Thunderbird or Postbox profile. Every other directory is walked.
- A zero-length file with a sibling `<name>.msf` is an empty mbox. Nothing is read from an empty file.
- Every other file is classified from at most its first 1024 bytes, credential stores such as `logins.json` and `*.sqlite` included: mbox if the first line is a separator, The Bat! base if it starts with `20 06 79 19`.
- A separator line is `From ` alone, or `From <token>`, a weekday, a month, a day and a time with optional seconds, followed by a space or the end of the line.
- Mbox messages are counted by streaming the file in chunks. The count of a The Bat! base is the message count in the `.tbi` beside it, read as a little-endian 32-bit integer at offset 12.

## Why a persistent profile

Playwright's default context is incognito-like, and Chromium keeps OPFS in memory there. `docs/browser-support.md` measures 1.3 to 1.6 MB/s instead of 6.8 MB/s. A 13 GB archive would index into RAM, take about five times as long and could exhaust memory. The spec therefore opens `chromium.launchPersistentContext` on a temporary profile directory, which it removes afterwards.
