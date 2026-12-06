# Benchmarks

`npm run bench` measures indexing speed and query latency on a generated archive. It prints and records numbers. No number makes it fail. It is not part of `npm test`, `npm run test:e2e` or CI.

## Running it

```
npm run bench -- [--messages <n>] [--only node|chromium] [--skip-attribution]
```

The default is 100 000 messages and both variants. The Chromium variant takes about 10 minutes at 100 000 messages. It indexes the archive twice, once through the product worker for the headline numbers and once in a bench worker for the stage split and the re-index timings. `--skip-attribution` leaves out the bench worker run, so Chromium indexes the archive once and writes no `chromium-attribution.json`.

The generator writes the archive once to `<os tmpdir>/exhumail-bench/v<generator version>-<messages>-1/` and reuses it while `.complete` exists. Raw results go to `test-results/bench/<variant>.json`. Each variant also writes `<variant>-attribution.json` there, with the read/parse/hash/write split and the other measurements behind the findings below. Only a run of both variants at the default 100 000 messages rewrites the results table in this document. Any other run prints its tables and leaves the document alone.

At 1 000 000 messages the run is `npm run bench -- --messages 1000000 --only chromium --skip-attribution`. Indexing took 3 203 s (5.8 MB/s) in the latest run and 3 397 s and 3 502 s in two earlier ones. Generating the 18.5 GB archive the first time took 18 minutes more in the latest run. It is cached in `<os tmpdir>/exhumail-bench/v1-1000000-1/`, and the run needs about 40 GB free there.

## What is measured

- Indexing: `indexArchive` over all mailboxes, in MB/s (1 MB = 1 000 000 bytes) and messages/s. The messages count includes duplicates.
- Queries: ten representative queries, each run twice untimed and then 20 times, with `limit: 50, offset: 0, includeDeleted: false`. One sample is the time for the rows plus the total. The table shows p50 and p95.
- Deepest page (Chromium only): six cases, the default list, folder Box-07, `rechnung`, `from:mueller` and the whole list sorted by sender and by subject. Each reads the last page the list would load, with the list's page size of 100 and without the total, twice untimed and then 20 times. The untimed samples include the one-time build of the hit list, so the timed samples show a page read from an existing list.
- Node variant: core code runs through Vite's `ssrLoadModule` against an in-memory SQLite database. Above 20 000 messages, a 20 000-message run first checks the database size, and the run is capped if the requested count would exceed about 1 GB. The Chromium variant runs the full corpus in headless Chromium through Playwright, with the real worker on opfs-sahpool, served by a Vite dev server on an ephemeral port. The page gets the archive through `setInputFiles` on the directory, so the files stay on disk. Each page runs in a new on-disk Chromium profile in a temporary directory, deleted afterwards, so OPFS starts empty. An incognito context is not used, see the findings. Query samples include the Comlink round trip.

## Targets

- Indexing: at least 20 MB/s in Chromium. Node shows `n/a`.
- Queries: p95 under 200 ms.

The tables mark the Chromium indexing speed and each query time `met` or `missed` against these targets. They are reference points; a missed target fails nothing.

## The archive

Deterministic from the seed (`GENERATOR_VERSION` 1, seed 1), about 2 GB at 100 000 messages, all content synthetic.

- 20 mailboxes `Mail/Local Folders/Inbox.sbd/Box-01` to `Box-20` with equal message counts. Odd boxes use CRLF, even boxes LF.
- 200 senders on `example.com`, built from 20 first and 10 last names (including Jürgen and Müller). 1 to 3 recipients per message. Dates uniform from 2005 to 2024.
- Subjects of 3 to 8 words from a 400-word vocabulary. Bodies of 20 to 120 lines.
- `X-Mozilla-Status`: 70% `0001`, 20% `0000`, 5% `0005`, 5% `0009`.
- 10% have one base64 PDF attachment of 10 to 200 KB, 5% are HTML only, 2% are exact copies of an earlier message in another box.

## Results

<!-- bench-results:start -->

| Variant  | Storage      | Messages | MB     | Seconds | MB/s | Messages/s | Target (20 MB/s)        |
| -------- | ------------ | -------- | ------ | ------- | ---- | ---------- | ----------------------- |
| node     | memory       | 100000   | 1845.9 | 199.1   | 9.3  | 502        | n/a                     |
| chromium | opfs-sahpool | 100000   | 1845.9 | 287.8   | 6.4  | 348        | missed (6.4 vs 20 MB/s) |

| Query           | Text                        | node hits | node p50 ms | node p95 ms | node target | chromium hits | chromium p50 ms | chromium p95 ms | chromium target |
| --------------- | --------------------------- | --------- | ----------- | ----------- | ----------- | ------------- | --------------- | --------------- | --------------- |
| newest page     | ``                          | 93131     | 19.4        | 21.2        | met         | 93131         | 21.4            | 24.3            | met             |
| word            | `rechnung`                  | 5232      | 29.9        | 34.0        | met         | 5232          | 30.5            | 33.7            | met             |
| compound        | `stromrechnung`             | 1485      | 19.1        | 23.5        | met         | 1485          | 19.5            | 24.0            | met             |
| phrase          | `"quarterly report"`        | 3         | 8.2         | 9.9         | met         | 3             | 9.4             | 13.0            | met             |
| prefix          | `rech*`                     | 5232      | 22.9        | 26.4        | met         | 5232          | 23.8            | 28.0            | met             |
| sender          | `from:mueller`              | 9168      | 109.1       | 143.9       | met         | 9168          | 111.5           | 164.6           | met             |
| subject and NOT | `subject:invoice -urgent`   | 1226      | 18.5        | 22.8        | met         | 1226          | 20.7            | 27.7            | met             |
| OR              | `meeting OR termin`         | 4145      | 31.3        | 33.2        | met         | 4145          | 30.7            | 34.2            | met             |
| flag and date   | `has:attachment after:2015` | 4617      | 59.3        | 67.0        | met         | 4617          | 61.2            | 84.8            | met             |
| folder and flag | `is:unread folder:box-07`   | 978       | 18.9        | 21.8        | met         | 978           | 21.3            | 26.5            | met             |

| Deepest page               | Text           | Folder                          | chromium offset | chromium p50 ms | chromium p95 ms | chromium target |
| -------------------------- | -------------- | ------------------------------- | --------------- | --------------- | --------------- | --------------- |
| deepest page: default list | ``             |                                 | 93100           | 0.6             | 0.9             | met             |
| deepest page: folder       | ``             | Mail/Local Folders/Inbox/Box-07 | 4700            | 0.5             | 0.6             | met             |
| deepest page: word         | `rechnung`     |                                 | 5200            | 0.5             | 0.6             | met             |
| deepest page: from:        | `from:mueller` |                                 | 9100            | 1.5             | 1.7             | met             |
| deepest page: by sender    | ``             |                                 | 93100           | 0.6             | 0.7             | met             |
| deepest page: by subject   | ``             |                                 | 93100           | 0.5             | 0.6             | met             |

Targets: indexing at least 20 MB/s (Chromium only), query p95 under 200 ms.

Machines:

- node: Intel(R) Xeon(R) E-2234 CPU @ 3.60GHz, 8 cores, 31 GB, linux, Node v24.21.0
- chromium: Intel(R) Xeon(R) E-2234 CPU @ 3.60GHz, 8 cores, 31 GB, linux, Chromium 159.0.8154.6 headless

<!-- bench-results:end -->

## Findings

Unless a paragraph names another command, the numbers below come from `npm run bench`, the run that wrote the table above. Both variants ran the full 100 000 messages (1 846 MB). The Node database was 545 MB. Machine: Xeon E-2234, 8 cores, 31 GB, Node 24, Chromium 159 headless, with a load average of 1.4 to 2.4 during the run (1.3 to 3.2 during the 1 000 000-message run). One cold run each. The p95 over 20 samples is the second-slowest sample.

**Chromium indexed at 6.4 MB/s against the 20 MB/s target. All ten queries are under 200 ms p95 in Chromium (slowest 164.6 ms).**

The product indexes with `cache_size = -65536` and `locking_mode = EXCLUSIVE` (the build's default cache is 16 MiB, smaller than the 100k working set).

### Incognito was the cause of the first slow numbers

The bench once ran Chromium in `browser.newContext()`, an incognito context. There Chromium sends every `FileSystemSyncAccessHandle` call to the browser process, and indexing makes many of them. With that version of `npm run bench`, indexing took 1 384.7 s (1.3 MB/s) and 7 of 10 queries missed 200 ms, because the 16 MiB default cache read pages again for every query. On a disk profile with the PRAGMAs of the time, the same command took 295 s (6.3 MB/s). The same slowness applies to a private window, see `browser-support.md`.

### Indexing speed

Chromium on OPFS indexed at 6.4 MB/s (348 messages/s, 287.8 s), 32% of the 20 MB/s target, against 9.3 MB/s (199.1 s) for Node in memory. A second Chromium run in a bench worker timed each stage (293.1 s in total):

| Part                           | Chromium s | Share of total | Node s | Share of total |
| ------------------------------ | ---------- | -------------- | ------ | -------------- |
| Database writes (`writeBatch`) | 129.8      | 44%            | 104.0  | 52%            |
| Parsing                        | 118.5      | 40%            | 44.9   | 23%            |
| Reading and separator scan     | 29.7       | 10%            | 24.2   | 12%            |
| SHA-256                        | 9.8        | 3%             | 15.8   | 8%             |
| Unattributed                   | 5.3        | 2%             | 10.2   | 5%             |

Parsing took about 2.6 times as long as in Node. Writes to OPFS took about 1.2 times as long as Node's writes to memory, so storage is not what holds indexing back. Writes and parsing together are 84% of the Chromium time, so the 20 MB/s target would need both cut.

Candidates, none tried: splitting parsing across workers and cheaper attachment decoding.

On Node, a reader-only pass runs at 62 MB/s, including 5.4 s to unescape and normalise each message for the hash. Messages with an attachment (10% of them) took 31.1 s to parse (3.2 ms each), the others 13.8 s (0.16 ms each); postal-mime decodes every attachment only to get its size. The separator check costs 0.14 s per 1.33 M lines against 0.12 s for an inlined prefix test.

### Re-indexing a changed mailbox

Re-indexing once cleared a changed mailbox in one transaction and then read it again. `clearSource` deleted the mailbox's rows from `fts_tri`, and that delete grew with the size of the index. Chunking the delete, per-rowid deletes, `automerge`, `crisismerge` and `optimize` did not help. With that version of `npm run bench`, the Chromium bench worker indexed 100 000 messages, marked one 5 000-message mailbox changed and re-indexed it (`prepareSource` is `clearSource` plus the source update). The three rows ran one after the other on the same, growing index:

| Mailbox                | `prepareSource` s | of it `DELETE FROM fts_tri` s | Whole re-index s |
| ---------------------- | ----------------- | ----------------------------- | ---------------- |
| Box-01 (first indexed) | 0.2               | 0.03                          | 14.2             |
| Box-10                 | 6.4               | 4.8                           | 32.5             |
| Box-20                 | 10.0              | 8.8                           | 46.1             |

The `fts_tri` delete was 75 to 88% of the clear for the later mailboxes, and the whole re-index grew with each run, because each re-index added rows to the same index. A single large changed mailbox blocked the worker for seconds, and queries on the connection waited for it.

Re-indexing reads first. The changed mailbox is read before anything is cleared, and only the locations the read did not reach again are cleared afterwards. Messages that are still in the file keep their ids and rows, so nothing is deleted from `fts_tri` and only new messages are parsed. The Chromium bench worker indexes the 100 000-message archive, then appends one synthetic message to a 5 000-message mailbox (in that mailbox's line ending), bumps its size and modification time, and runs `indexArchive` over all 20 mailboxes. After each row the mailbox is indexed again from its original bytes, untimed, so every row starts from the same index. "Read and hash" is the reader pass over the changed mailbox plus `messageContent` and `contentHash` per message, without the store.

| Mailbox | Total s | Read and hash s | Parsed | `fts_tri` rows deleted |
| ------- | ------- | --------------- | ------ | ---------------------- |
| Box-01  | 2.3     | 1.7             | 1      | 0                      |
| Box-10  | 2.2     | 1.6             | 1      | 0                      |
| Box-20  | 2.2     | 1.6             | 1      | 0                      |

No row was deleted from `fts_tri`. Each run parsed one message and `fts_tri_docsize` grew by exactly one row.

The total took about 0.6 s longer than read and hash (2.2 to 2.3 s against 1.6 to 1.7 s). The remaining time is the store work for the 5 000 unchanged messages (new location, stale-location delete, hash lookups), which read and hash leaves out by definition. The stale-location delete is written as `EXISTS (SELECT 1 FROM temp.stale_location WHERE location_id = message_location.id)`. With `id IN (SELECT location_id FROM temp.stale_location)` instead, each delete got slower as the mailbox had more stale locations; `npm run bench` on that version took 6.8 to 7.1 s for the same re-index.

### Query plans (Node)

| Query                       | p95     | Plan                                              |
| --------------------------- | ------- | ------------------------------------------------- |
| default list (`''`, newest) | 21.0 ms | `SCAN m USING INDEX message_date`, no temp sort   |
| `is:deleted` (newest)       | 30.2 ms | scan of `message`, `USE TEMP B-TREE FOR ORDER BY` |

Both are far below 200 ms at 100k messages. An `(is_deleted, date, id)` index is not needed.

### Queries

In Node all ten queries are under 200 ms p95. The slowest two are `from:mueller` (143.9 ms, 9 168 hits) and `has:attachment after:2015` (67.0 ms).

In Chromium on a disk profile all ten queries are under 200 ms p95. The slowest are `from:mueller` (164.6 ms), `has:attachment after:2015` (84.8 ms) and `meeting OR termin` (34.2 ms), and none is more than 21 ms above Node's p95 for the same query.

### Paging at 1 000 000 messages

Two runs of `npm run bench -- --messages 1000000 --only chromium --skip-attribution` on the 1 000 000-message archive (18 504 MB). Before is an earlier run, before the hit list. Latest is the run whose indexing time Running it gives.

| Deepest page                 | Offset | Before p50 ms | Before p95 ms | Latest p50 ms | Latest p95 ms |
| ---------------------------- | ------ | ------------- | ------------- | ------------- | ------------- |
| default list                 | 930900 | 3230.5        | 3454.4        | 0.9           | 1.8           |
| folder Box-07                | 46700  | 75.4          | 86.7          | 0.4           | 2.0           |
| `rechnung`                   | 51700  | 287.9         | 352.0         | 0.9           | 1.1           |
| `from:mueller`               | 93200  | 811.2         | 895.1         | 1.6           | 2.0           |
| whole list sorted by sender  | 930900 | 3182.6        | 3666.1        | 1.0           | 5.0           |
| whole list sorted by subject | 930900 | 3446.8        | 4033.3        | 1.0           | 1.6           |

Before, every page evaluated the whole hit set again. Now the worker keeps the ids of the hits in list order per query, 8 bytes per hit. It builds that list when the second page of a query is read, drops it when an index run starts or the archive closes, and reads each later page by id.

The table leaves out two costs. The first page of a query also counts the total and does not read from the list, so the hit list does not change it. The default list took 313.8 and 360.1 ms p50 and p95 before and 356.7 and 464.6 ms in the latest run, `rechnung` 492.1 and 555.3 ms before and 542.8 and 571.3 ms in the latest run. `from:mueller` took 2 125.7 and 2 247.8 ms before and 1 775.1 and 2 097.2 ms in the latest run, which has the trigram route for addresses. Building the list costs one more evaluation of the query, once per query.

### Address searches

`from:`, `to:` and `cc:` take their candidates from the trigram index when the value is selective. When the trigram index offers more candidates than one fifth of the messages, the search scans the address table instead, because narrowing that many candidates was slower than the scan. A value shorter than 3 or longer than 1000 characters, or with characters whose case folding differs between JavaScript and SQLite, keeps the scan too.

### CJK bigrams

The word index stores each run of CJK letters as its overlapping bigrams. To measure the cost, `npm run bench -- --only node` ran once before and once after that change. The Node database on the bench archive was 532 504 576 bytes (532.5 MB) both times, a change of 0.0%. The bench archive holds no CJK text, so this says nothing about the cost for CJK-heavy mail.
