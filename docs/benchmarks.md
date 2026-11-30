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

Node variant, in-memory database, 100 000 messages (1 846 MB, 520 MB database; the 20k size check projected 525 MB, so the run was not capped). Machine: Xeon E-2234, 8 cores, 31 GB, Node 24. Nothing was optimised. The Chromium column comes with the OPFS run.

### Indexing cost split

The indexer took 188 s (9.8 MB/s, 532 messages/s).

| Part                                                           | Seconds | Share |
| -------------------------------------------------------------- | ------- | ----- |
| Reading and separator scan                                     | 17.6    | 9%    |
| Parsing                                                        | 44.8    | 24%   |
| SHA-256                                                        | 16.3    | 9%    |
| Everything else (normalising for the hash, SQLite writes, FTS) | 109.4   | 58%   |

A reader-only pass over the same files runs at 80 MB/s, including 5.4 s to unescape and normalise each message for the hash. The database work is the largest cost. Parsing is second.

- Attachments: 9 707 messages with an attachment took 31.7 s to parse (3.3 ms each), 88 355 without took 13.1 s (0.15 ms each). The attachment messages are 10% of the messages and about 17% of the whole indexing time. postal-mime decodes every attachment only to get its size.
- Separator check: one 92 MB mailbox (1.33 M lines) takes 0.147 s with `isMboxSeparatorBytes` and 0.115 s with an inlined prefix test over the same lines. The `.every` closure costs about 0.03 s per mailbox, under 3% of the read time.

### Replacing a changed source

`clearSource` runs in one transaction. With 5 000 messages per mailbox it took 0.1 to 1 s for six mailboxes and 2.5 to 9.4 s for the other 14, 94 s for all 20. A single 100 000-message mailbox would block the worker for a minute or more if this scales linearly. That is too long for an unattended re-index, and queries on the same connection wait for it. Chunking the delete is the likely fix. This is in-memory SQLite; the OPFS run shows whether it is worse.

### Query plans

| Query                       | p95     | Plan                                              |
| --------------------------- | ------- | ------------------------------------------------- |
| default list (`''`, newest) | 11.8 ms | `SCAN m USING INDEX message_date`, no temp sort   |
| `is:deleted` (newest)       | 31.0 ms | scan of `message`, `USE TEMP B-TREE FOR ORDER BY` |

Both are far below 200 ms at 100k messages. An `(is_deleted, date, id)` index is not needed.

### Queries

All ten queries are under 200 ms p95. The slowest are `from:mueller` (138.6 ms, 9 168 hits) and `is:unread folder:box-07` (111.5 ms, newest sort). Neither was investigated.
