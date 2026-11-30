# Benchmarks

`npm run bench` measures indexing speed and query latency on a generated archive. It is not part of `npm test`, `npm run test:e2e` or CI.

## Running it

```
npm run bench -- [--messages <n>] [--only node|chromium]
```

The default is 100 000 messages and both variants. The Chromium variant is not implemented yet, so `--only chromium` exits with an error and the default run does the Node variant only.

The generator writes the archive once to `<os tmpdir>/exhumail-bench/v<generator version>-<messages>-1/` and reuses it while `.complete` exists. Raw results go to `test-results/bench/<variant>.json`. The Node run also writes `node-attribution.json` there, with the read/parse/hash split and the other measurements behind the findings below. The table between the markers is rebuilt from the JSON files present.

## What is measured

- Indexing: `indexArchive` over all mailboxes, in MB/s (1 MB = 1 000 000 bytes) and messages/s. The messages count includes duplicates.
- Queries: ten representative queries, each run twice untimed and then 20 times, with `limit: 50, offset: 0, includeDeleted: false`. One sample is the time for the rows plus the total. The table shows p50 and p95.
- Node variant: core code runs through Vite's `ssrLoadModule` against an in-memory SQLite database. A 20k-message run first checks the database size, and the run is capped if 100k messages would exceed about 1 GB. The Chromium variant runs the full corpus on OPFS.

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
<!-- bench-results:end -->

## Findings

Node variant, in-memory database, 100 000 messages (1 846 MB, 520 MB database). The 20k size check ran first in the same process and projected 525 MB, so the run was not capped. Machine: Xeon E-2234, 8 cores, 31 GB, Node 24. One cold run, nothing optimised. The p95 over 20 samples is the second-slowest sample. The Chromium column comes with the OPFS run in Task 9.

### Indexing misses the target on Node

Node in-memory indexed at 9.4 MB/s (507 messages/s, 197 s), about half the 20 MB/s target. The target is judged on Chromium, which has not been run. Nothing in the Node run suggests that OPFS closes the gap, since OPFS adds storage cost on top of the same SQLite work.

| Part                                                         | Seconds | Share |
| ------------------------------------------------------------ | ------- | ----- |
| Database writes (`writeBatch`)                               | 104.7   | 53%   |
| Parsing                                                      | 46.5    | 24%   |
| Reading and separator scan                                   | 17.7    | 9%    |
| SHA-256                                                      | 17.2    | 9%    |
| Unattributed (unescape and normalise for the hash, the rest) | 11.1    | 6%    |

A reader-only pass over the same files runs at 76 MB/s, including 5.7 s to unescape and normalise each message for the hash. The database writes are the largest cost, then parsing.

- Attachments: 9 707 messages with an attachment took 33.3 s to parse (3.4 ms each), 88 355 without took 13.2 s (0.15 ms each). The attachment messages are 10% of the messages and about 17% of the indexing time. postal-mime decodes every attachment only to get its size.
- Separator check: one 92 MB mailbox (1.33 M lines) takes 0.174 s with `isMboxSeparatorBytes` and 0.124 s with an inlined prefix test over the same lines. The `.every` closure costs about 0.05 s per mailbox, under 5% of the read time.

### Replacing a changed source

`clearSource` runs in one transaction. On 5 000-message mailboxes it took 0.2 to 9.9 s each (0.2 to 1 s for six of them, 2.4 to 9.9 s for the other 14), 98 s for all 20. A single 100 000-message mailbox would block the worker for well over a minute, and queries on the connection wait for it.

A probe on the 20k archive located the cost: `DELETE FROM fts_tri WHERE rowid IN (orphans)`. The first delete takes about 6 ms, later ones 0.6 to 1.4 s per 1k-message mailbox, growing with the index size. The aggregate triggers, orphan detection and the delete from `fts` take a few ms each. Chunking the delete, per-rowid deletes, `automerge`, `crisismerge` and `optimize` did not help.

Candidates, not decided:

- Use `AUTOINCREMENT` message ids so ids are never reused, and leave stale trigram rows in place, filtered out by a join to `message`.
- Rebuild `fts_tri` once when a whole source is replaced.

The choice waits for the OPFS numbers from Task 9. This run is in-memory SQLite.

### Query plans

| Query                       | p95     | Plan                                              |
| --------------------------- | ------- | ------------------------------------------------- |
| default list (`''`, newest) | 14.4 ms | `SCAN m USING INDEX message_date`, no temp sort   |
| `is:deleted` (newest)       | 27.8 ms | scan of `message`, `USE TEMP B-TREE FOR ORDER BY` |

Both are far below 200 ms at 100k messages. An `(is_deleted, date, id)` index is not needed.

### Queries

All ten queries are under 200 ms p95. The slowest two:

- `from:mueller` (123.6 ms, 9 168 hits) is a leading-`%` `LIKE`, so it scans the whole `address` table. It does so twice, once for the rows and once for the total.
- `is:unread folder:box-07` (142.3 ms, newest sort) scans `message` for the flag and all of `message_location` for the folder, then intersects the two. The total repeats the work.

Computing the total on the first page only is already planned for M4.
