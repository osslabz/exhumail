# Exhumail

Open, browse and search old email archives (mbox, The Bat! `.tbb`) in the browser. Everything runs locally; no data leaves the machine, and source files are never modified.

Work in progress. See [docs/briefing.md](docs/briefing.md) for scope and roadmap.

## Development

Needs Node 24. Install with `npm ci`.

| Script                 | What it does                                                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------------- |
| `npm run dev`          | Dev server on port 8087                                                                        |
| `npm run build`        | Hosted build into `dist/`                                                                      |
| `npm run build:single` | Single-file build into `dist-single/`                                                          |
| `npm run preview`      | Serves `dist/` on port 8088 and fails if it is taken                                           |
| `npm run lint`         | ESLint                                                                                         |
| `npm run format`       | Prettier                                                                                       |
| `npm run typecheck`    | `svelte-check`, then `tsc -p src/core` (core has no DOM types)                                 |
| `npm test`             | Unit tests with Vitest                                                                         |
| `npm run test:e2e`     | Browser tests with Playwright                                                                  |
| `npm run probe`        | Builds both flavors, runs the capability probe, updates the table in `docs/browser-support.md` |
| `npm run probe:render` | Rewrites that table from `test-results/probe/` and any files you pass                          |
| `npm run fixtures`     | Regenerates the synthetic archive trees under `fixtures/` (byte-identical on every run)        |

Port 8086 is reserved for a local server that serves `dist/` under a subpath.

## License

Apache-2.0
