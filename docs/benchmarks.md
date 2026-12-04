# Benchmarks

`npm run bench` measures indexing speed and query latency on a generated archive. It is not part of `npm test`, `npm run test:e2e` or CI.

## Running it

```
npm run bench -- [--messages <n>] [--only node|chromium]
```

The default is 100 000 messages and both variants. The Chromium variant takes about 12 minutes at 100 000 messages: it indexes the archive twice, once through the product worker for the headline numbers and once in a bench worker for the stage split and the re-index timings.

The generator writes the archive once to `<os tmpdir>/exhumail-bench/v<generator version>-<messages>-1/` and reuses it while `.complete` exists. Raw results go to `test-results/bench/<variant>.json`. Each variant also writes `<variant>-attribution.json` there, with the read/parse/hash/write split and the other measurements behind the findings below. The table between the markers is rebuilt from the JSON files present.

## What is measured

- Indexing: `indexArchive` over all mailboxes, in MB/s (1 MB = 1 000 000 bytes) and messages/s. The messages count includes duplicates.
- Queries: ten representative queries, each run twice untimed and then 20 times, with `limit: 50, offset: 0, includeDeleted: false`. One sample is the time for the rows plus the total. The table shows p50 and p95.
- Node variant: core code runs through Vite's `ssrLoadModule` against an in-memory SQLite database. A 20k-message run first checks the database size, and the run is capped if 100k messages would exceed about 1 GB. The Chromium variant runs the full corpus in headless Chromium through Playwright, with the real worker on opfs-sahpool, served by a Vite dev server on an ephemeral port. The page gets the archive through `setInputFiles` on the directory, so the files stay on disk. Each page runs in a new on-disk Chromium profile in a temporary directory, deleted afterwards, so OPFS starts empty. An incognito context is not used, see the findings. Query samples include the Comlink round trip.

## Targets

- Indexing: at least 20 MB/s in Chromium. Node shows `n/a`.
- Queries: p95 under 200 ms.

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
| node     | memory       | 100000   | 1845.9 | 188.2   | 9.8  | 531        | n/a                     |
| chromium | opfs-sahpool | 100000   | 1845.9 | 271.4   | 6.8  | 368        | missed (6.8 vs 20 MB/s) |

| Query           | Text                        | node hits | node p50 ms | node p95 ms | node target | chromium hits | chromium p50 ms | chromium p95 ms | chromium target |
| --------------- | --------------------------- | --------- | ----------- | ----------- | ----------- | ------------- | --------------- | --------------- | --------------- |
| newest page     | ``                          | 93131     | 9.8         | 10.4        | met         | 93131         | 10.6            | 14.3            | met             |
| word            | `rechnung`                  | 5232      | 21.9        | 27.9        | met         | 5232          | 21.1            | 25.4            | met             |
| compound        | `stromrechnung`             | 1485      | 14.0        | 15.2        | met         | 1485          | 13.6            | 16.1            | met             |
| phrase          | `"quarterly report"`        | 3         | 6.1         | 7.5         | met         | 3             | 6.1             | 8.9             | met             |
| prefix          | `rech*`                     | 5232      | 17.7        | 20.3        | met         | 5232          | 16.4            | 20.5            | met             |
| sender          | `from:mueller`              | 9168      | 114.7       | 121.5       | met         | 9168          | 98.1            | 140.2           | met             |
| subject and NOT | `subject:invoice -urgent`   | 1226      | 13.9        | 18.6        | met         | 1226          | 13.2            | 15.8            | met             |
| OR              | `meeting OR termin`         | 4145      | 27.8        | 37.0        | met         | 4145          | 21.8            | 26.9            | met             |
| flag and date   | `has:attachment after:2015` | 4617      | 39.3        | 51.2        | met         | 4617          | 38.6            | 42.6            | met             |
| folder and flag | `is:unread folder:box-07`   | 978       | 98.6        | 112.1       | met         | 978           | 87.2            | 108.9           | met             |

Targets: indexing at least 20 MB/s (Chromium only), query p95 under 200 ms.

Machines:

- node: Intel(R) Xeon(R) E-2234 CPU @ 3.60GHz, 8 cores, 31 GB, linux, Node v24.21.0
- chromium: Intel(R) Xeon(R) E-2234 CPU @ 3.60GHz, 8 cores, 31 GB, linux, Chromium 159.0.8154.6 headless

<!-- bench-results:end -->

## Findings

Both variants ran the full 100 000 messages (1 846 MB). The Node database was 520 MB. Machine: Xeon E-2234, 8 cores, 31 GB, Node 24, Chromium 159 headless. One cold run each. The p95 over 20 samples is the second-slowest sample.

**Indexing misses the target: 6.8 MB/s in Chromium against 20 MB/s. All ten queries are under 200 ms p95 in Chromium (slowest 140.2 ms).**

The product indexes with `cache_size = -65536` and `locking_mode = EXCLUSIVE` (the build's default cache is 16 MiB, smaller than the 100k working set).

### Incognito was the cause of the first slow numbers

The first Chromium run used `browser.newContext()`, an incognito context. There Chromium sends every `FileSystemSyncAccessHandle` call to the browser process (0.3 to 0.6 ms per call against 1 to 7 µs on a disk profile), and indexing makes about 2 million of them at 100k. That run took 1 384.7 s (1.3 MB/s) and 7 of 10 queries missed 200 ms, because the 16 MiB default cache re-read 2 300 to 8 800 pages per query. On a disk profile with the earlier PRAGMAs the same indexing took 295 s (6.3 MB/s). The same slowness applies to a private window, see `browser-support.md`.

### Indexing misses the target

Chromium on OPFS indexed at 6.8 MB/s (368 messages/s, 271.4 s), 34% of the 20 MB/s target, against 9.8 MB/s (188.2 s) for Node in memory. The indexer is CPU-bound in the worker, not storage-bound: the same indexer on an in-memory database in the same Chromium reached 7.7 MB/s at 20k messages, and storage settings moved a 20k run only between 6.0 and 7.75 MB/s. A second Chromium run in a bench worker timed each stage (282.2 s in total):

| Part                           | Chromium s | Share of total | Node s | Share of total |
| ------------------------------ | ---------- | -------------- | ------ | -------------- |
| Database writes (`writeBatch`) | 124.5      | 44%            | 99.2   | 53%            |
| Parsing                        | 148.0      | 52%            | 42.4   | 23%            |
| Reading and separator scan     | 20.5       | 7%             | 17.5   | 9%             |
| SHA-256                        | 9.0        | 3%             | 19.0   | 10%            |
| Unattributed                   | -19.7      | -7%            | 10.0   | 5%             |

The Chromium stage timers add up to 302 s, more than the 282 s wall time. The reason is not measured, so the split is rough and the unattributed row is not a real quantity. Parsing took about 3.5 times as long as in Node and is the largest stage, and writes about 1.3 times as long (both rough, from the split). The 20 MB/s target would need the parse cost cut as well as the writes.

Candidates, none tried: splitting parsing across workers and cheaper attachment decoding.

On Node, a reader-only pass runs at 67 MB/s, including 6.2 s to unescape and normalise each message for the hash. Messages with an attachment (10% of them) took 30.3 s to parse (3.1 ms each), the others 12.2 s (0.14 ms each); postal-mime decodes every attachment only to get its size. The separator check costs 0.19 s per 1.33 M lines against 0.15 s for an inlined prefix test.

### Re-indexing a changed mailbox

With a full clear before re-reading, a changed mailbox was cleared in one transaction and then read again. The numbers in this part are from that approach.

`clearSource` runs in one transaction. On Node (in memory) 5 000-message mailboxes took 0.2 to 10.1 s each. A probe on the 20k archive located the cost in `DELETE FROM fts_tri WHERE rowid IN (orphans)`: the first delete takes about 6 ms, later ones 0.6 to 1.4 s per 1k-message mailbox, growing with the index size. The aggregate triggers, orphan detection and the delete from `fts` take a few ms each. Chunking the delete, per-rowid deletes, `automerge`, `crisismerge` and `optimize` did not help.

OPFS on a disk profile shows the same pattern at the same size. In the Chromium bench worker, after indexing 100 000 messages, one 5 000-message mailbox was marked changed and re-indexed (`prepareSource` is `clearSource` plus the source update). The three rows run one after the other on the same, growing index:

| Mailbox                | `prepareSource` s | of it `DELETE FROM fts_tri` s | Whole re-index s |
| ---------------------- | ----------------- | ----------------------------- | ---------------- |
| Box-01 (first indexed) | 0.2               | 0.03                          | 14.2             |
| Box-10                 | 6.4               | 4.8                           | 32.5             |
| Box-20                 | 10.0              | 8.8                           | 46.1             |

The `fts_tri` delete is 75 to 88% of the clear for the later mailboxes, and the whole re-index grows with each run (14, 33, 46 s), because each re-index adds rows to the same index. It is FTS5 CPU: on the disk profile the Box-10 delete makes 54 reads and 90 writes, which cost 0.2 s of its 5.4 s in an investigation run. In an incognito context the same deletes took 95.9 and 47.3 s, and re-indexing Box-10 and Box-20 took 252 s and 320 s, about 8 and 7 times as long as on the disk profile. A single large changed mailbox still blocks the worker for seconds, and queries on the connection wait for it.

Re-reading first, the changed mailbox is read before anything is cleared, and only the locations the read did not reach again are cleared afterwards. Messages that are still in the file keep their ids and rows, so nothing is deleted from `fts_tri` and only new messages are parsed. The Chromium bench worker indexes the 100 000-message archive, then appends one synthetic message to a 5 000-message mailbox (in that mailbox's line ending), bumps its size and modification time, and runs `indexArchive` over all 20 mailboxes. After each row the mailbox is indexed again from its original bytes, untimed, so every row starts from the same index. "Read and hash" is the reader pass over the changed mailbox plus `messageContent` and `contentHash` per message, without the store.

| Mailbox | Total s | Read and hash s | Parsed | `fts_tri` rows deleted |
| ------- | ------- | --------------- | ------ | ---------------------- |
| Box-01  | 2.4     | 2.0             | 1      | 0                      |
| Box-10  | 2.0     | 1.4             | 1      | 0                      |
| Box-20  | 2.0     | 1.5             | 1      | 0                      |

No `fts_tri` deletes: met. Each run parsed one message and `fts_tri_docsize` grew by exactly one row.

Total no slower than read and hash: missed by 0.4 to 0.6 s (2.0 to 2.4 s against 1.4 to 2.0 s). The remaining time is the store work for the 5 000 unchanged messages (new location, stale-location delete, hash lookups), which read and hash leaves out by definition. The stale-location delete is written as `EXISTS (SELECT 1 FROM temp.stale_location WHERE location_id = message_location.id)`. With `id IN (SELECT location_id FROM temp.stale_location)` instead, each delete got slower as the mailbox had more stale locations, and the same re-index took 6.8 to 7.1 s.

### Query plans (Node)

| Query                       | p95     | Plan                                              |
| --------------------------- | ------- | ------------------------------------------------- |
| default list (`''`, newest) | 13.8 ms | `SCAN m USING INDEX message_date`, no temp sort   |
| `is:deleted` (newest)       | 32.8 ms | scan of `message`, `USE TEMP B-TREE FOR ORDER BY` |

Both are far below 200 ms at 100k messages. An `(is_deleted, date, id)` index is not needed.

### Queries

Node: all ten queries are under 200 ms p95. The slowest two are `from:mueller` (121.5 ms, 9 168 hits, a leading-`%` `LIKE` scanning the whole `address` table twice, for the rows and for the total) and `is:unread folder:box-07` (112.1 ms).

Chromium on a disk profile: all ten queries are under 200 ms p95. The slowest are `from:mueller` (140.2 ms), `is:unread folder:box-07` (108.9 ms) and `has:attachment after:2015` (42.6 ms), and none is more than 20 ms above Node's p95 for the same query. Warm queries read no pages from OPFS, because the 64 MiB cache holds the working set.

Computing the total on the first page only would halve the work of the slowest queries.

### CJK bigrams

The word index stores each run of CJK letters as its overlapping bigrams. To measure the cost, `npm run bench -- --only node` ran once before and once after that change. The Node database on the bench archive was 532 504 576 bytes (532.5 MB) both times, a change of 0.0%. The bench archive holds no CJK text, so this says nothing about the cost for CJK-heavy mail.
