# Benchmarks

`npm run bench` measures indexing speed and query latency on a generated archive. It is not part of `npm test`, `npm run test:e2e` or CI.

## Running it

```
npm run bench -- [--messages <n>] [--only node|chromium]
```

The default is 100 000 messages and both variants. The Chromium variant takes about an hour at 100 000 messages: it indexes the archive twice, once through the product worker for the headline numbers and once in a bench worker for the stage split and re-index timings.

The generator writes the archive once to `<os tmpdir>/exhumail-bench/v<generator version>-<messages>-1/` and reuses it while `.complete` exists. Raw results go to `test-results/bench/<variant>.json`. Each variant also writes `<variant>-attribution.json` there, with the read/parse/hash/write split and the other measurements behind the findings below. The table between the markers is rebuilt from the JSON files present.

## What is measured

- Indexing: `indexArchive` over all mailboxes, in MB/s (1 MB = 1 000 000 bytes) and messages/s. The messages count includes duplicates.
- Queries: ten representative queries, each run twice untimed and then 20 times, with `limit: 50, offset: 0, includeDeleted: false`. One sample is the time for the rows plus the total. The table shows p50 and p95.
- Node variant: core code runs through Vite's `ssrLoadModule` against an in-memory SQLite database. A 20k-message run first checks the database size, and the run is capped if 100k messages would exceed about 1 GB. The Chromium variant runs the full corpus in headless Chromium through Playwright, with the real worker on opfs-sahpool, served by a Vite dev server on an ephemeral port. The page gets the archive through `setInputFiles` on the directory, so the files stay on disk. Each run uses a fresh browser context, so OPFS starts empty. Query samples include the Comlink round trip.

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
| node     | memory       | 100000   | 1845.9 | 185.1   | 10.0 | 540        | n/a                     |
| chromium | opfs-sahpool | 100000   | 1845.9 | 1384.7  | 1.3  | 72         | missed (1.3 vs 20 MB/s) |

| Query           | Text                        | node hits | node p50 ms | node p95 ms | node target | chromium hits | chromium p50 ms | chromium p95 ms | chromium target           |
| --------------- | --------------------------- | --------- | ----------- | ----------- | ----------- | ------------- | --------------- | --------------- | ------------------------- |
| newest page     | ``                          | 93131     | 9.7         | 11.3        | met         | 93131         | 743.3           | 949.9           | missed (949.9 vs 200 ms)  |
| word            | `rechnung`                  | 5232      | 21.7        | 25.1        | met         | 5232          | 1549.5          | 1783.7          | missed (1783.7 vs 200 ms) |
| compound        | `stromrechnung`             | 1485      | 13.8        | 17.8        | met         | 1485          | 16.0            | 20.8            | met                       |
| phrase          | `"quarterly report"`        | 3         | 5.8         | 7.1         | met         | 3             | 9.6             | 11.6            | met                       |
| prefix          | `rech*`                     | 5232      | 17.2        | 24.5        | met         | 5232          | 1459.8          | 1750.6          | missed (1750.6 vs 200 ms) |
| sender          | `from:mueller`              | 9168      | 117.6       | 177.8       | met         | 9168          | 3027.4          | 3564.7          | missed (3564.7 vs 200 ms) |
| subject and NOT | `subject:invoice -urgent`   | 1226      | 12.4        | 14.5        | met         | 1226          | 15.1            | 21.3            | met                       |
| OR              | `meeting OR termin`         | 4145      | 24.0        | 28.6        | met         | 4145          | 1581.3          | 2106.8          | missed (2106.8 vs 200 ms) |
| flag and date   | `has:attachment after:2015` | 4617      | 39.3        | 44.4        | met         | 4617          | 2941.6          | 3477.0          | missed (3477.0 vs 200 ms) |
| folder and flag | `is:unread folder:box-07`   | 978       | 102.6       | 128.2       | met         | 978           | 92.6            | 120.3           | met                       |

Targets: indexing at least 20 MB/s (Chromium only), query p95 under 200 ms.

Machines:

- node: Intel(R) Xeon(R) E-2234 CPU @ 3.60GHz, 8 cores, 31 GB, linux, Node v24.21.0
- chromium: Intel(R) Xeon(R) E-2234 CPU @ 3.60GHz, 8 cores, 31 GB, linux, Chromium 159.0.8154.6 headless

<!-- bench-results:end -->

## Findings

Both variants ran the full 100 000 messages (1 846 MB). The Node database was 520 MB, and the 20k size check projected 525 MB, so Node was not capped. Machine: Xeon E-2234, 8 cores, 31 GB, Node 24, Chromium 159 headless. One cold run each, nothing optimised. The p95 over 20 samples is the second-slowest sample.

**Both targets are missed on Chromium/OPFS: indexing at 1.3 MB/s against 20 MB/s, and p95 over 200 ms for 7 of the 10 queries (up to 3.6 s).**

### Indexing misses the target

Chromium on OPFS indexed at 1.3 MB/s (72 messages/s, 1 385 s), 6.5% of the 20 MB/s target and 7.7 times slower than Node in memory (10.0 MB/s, 185 s). The 20 MB/s target is about 15 times out of reach. Database writes are the cause. A second Chromium run in a bench worker timed each stage (1 387 s in total, the same speed):

| Part                           | Chromium s | Share | Node s | Share |
| ------------------------------ | ---------- | ----- | ------ | ----- |
| Database writes (`writeBatch`) | 1 132.5    | 82%   | 97.3   | 53%   |
| Parsing                        | 156.2      | 11%   | 41.9   | 23%   |
| Reading and separator scan     | 21.8       | 2%    | 17.4   | 9%    |
| SHA-256                        | 9.9        | 1%    | 18.9   | 10%   |
| Unattributed                   | 66.4       | 5%    | 9.7    | 5%    |

Writes take 11.6 times longer on OPFS than in memory. Even with writes at Node's speed, the Chromium total would be about 352 s (5.2 MB/s), so the 20 MB/s target needs the parse cost cut too. Parsing is 3.7 times slower in the worker than in Node.

Candidates from the spec and M2, none tried: larger or fewer write transactions, and splitting parsing across workers. Writes, not scanning or hashing, are the first thing to look at; batching lines per chunk in the scanner would not help, since reading is 2%.

On Node, a reader-only pass runs at 70 MB/s, including 5.8 s to unescape and normalise each message for the hash. Messages with an attachment (10% of them) took 29.9 s to parse (3.1 ms each), the others 12.1 s (0.14 ms each); postal-mime decodes every attachment only to get its size. The separator check costs 0.15 s per 1.33 M lines against 0.11 s for an inlined prefix test.

### Replacing a changed source

`clearSource` runs in one transaction. On Node (in memory) 5 000-message mailboxes took 0.2 to 9.9 s each. A probe on the 20k archive located the cost in `DELETE FROM fts_tri WHERE rowid IN (orphans)`: the first delete takes about 6 ms, later ones 0.6 to 1.4 s per 1k-message mailbox, growing with the index size. The aggregate triggers, orphan detection and the delete from `fts` take a few ms each. Chunking the delete, per-rowid deletes, `automerge`, `crisismerge` and `optimize` did not help.

OPFS shows the same pattern, about 15 times larger. In the Chromium bench worker, after indexing 100 000 messages, one 5 000-message mailbox was marked changed and re-indexed (`prepareSource` is `clearSource` plus the source update):

| Mailbox                | `prepareSource` s | of it `DELETE FROM fts_tri` s | Whole re-index s |
| ---------------------- | ----------------- | ----------------------------- | ---------------- |
| Box-01 (first indexed) | 4.9               | 0.1                           | 99.3             |
| Box-10                 | 116.2             | 95.9                          | 251.7            |
| Box-20                 | 77.5              | 47.3                          | 319.5            |

The `fts_tri` delete is 62 to 83% of the clear for the later mailboxes, and the whole re-index grows with each run (99, 252, 319 s), because each re-index adds rows to the same index. A single large changed mailbox would block the worker for minutes, and queries on the connection wait for it. This is the decision input for the `fts_tri` fix.

Candidates, not decided:

- Use `AUTOINCREMENT` message ids so ids are never reused, and leave stale trigram rows in place, filtered out by a join to `message`.
- Rebuild `fts_tri` once when a whole source is replaced.

### Query plans (Node)

| Query                       | p95     | Plan                                              |
| --------------------------- | ------- | ------------------------------------------------- |
| default list (`''`, newest) | 13.8 ms | `SCAN m USING INDEX message_date`, no temp sort   |
| `is:deleted` (newest)       | 32.8 ms | scan of `message`, `USE TEMP B-TREE FOR ORDER BY` |

Both are far below 200 ms at 100k messages. An `(is_deleted, date, id)` index is not needed.

### Queries

Node: all ten queries are under 200 ms p95. The slowest two are `from:mueller` (177.8 ms, 9 168 hits, a leading-`%` `LIKE` scanning the whole `address` table twice, for the rows and for the total) and `is:unread folder:box-07` (128.2 ms).

Chromium on OPFS misses 200 ms p95 on 7 of 10: `from:mueller` 3 565 ms, `has:attachment after:2015` 3 477 ms, `meeting OR termin` 2 107 ms, `rechnung` 1 784 ms, `rech*` 1 751 ms, `''` newest page 950 ms. Only the three queries with few candidate rows (`stromrechnung`, `"quarterly report"`, `subject:invoice -urgent`) and `is:unread folder:box-07` (120 ms) pass. Queries that touch many rows are 60 to 100 times slower than on Node. The time was not attributed here, so the cause is open. The likely one is page reads from OPFS with SQLite's default page cache, which an in-memory database never pays. That is a guess, not a measurement.

Computing the total on the first page only is already planned for M4 and halves the work of the slowest queries.
