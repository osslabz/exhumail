# Contributing

## Setup

Use the Node version in `.nvmrc`, then install:

```
npm ci
npx playwright install
npm run dev
```

The dev server listens on port 8087. [README.md](README.md) lists every script.

## Tests

- `npm test` runs the unit tests with Vitest.
- `npm run test:coverage` runs them with coverage and fails when it drops below the thresholds in `vitest.config.ts`.
- `npm run test:e2e` runs the Playwright specs in Chromium, Firefox and WebKit, over `http` and from the single-file build. It builds the app and starts the servers on ports 8088 and 8086 itself. Outside CI, it reuses a server already listening on either port, and a reused server on 8088 means nothing is built. With `EXHUMAIL_PREBUILT=1` it tests the `dist/` and `dist-single/` already built instead, as CI does.
- CI builds both flavors in one job and runs lint, the format check, the type check and `npm run test:coverage` in another. One Playwright job per project tests that build, with the browsers cached. A push to `main` deploys `dist/` once every job passes.

Pull requests run CI. Run `npm run lint`, `npm run format:check` and `npm run typecheck` before you push.

## Fixtures only

Never put real mail in the repository, in a test, in a screenshot or in an issue. That includes a single message, a subject line or an address. Tests use the synthetic archives under `fixtures/`, which `npm run fixtures` generates.

Every parsing bug gets a synthetic regression fixture. Add it to the trees in `scripts/fixtures/`, run `npm run fixtures` and commit the result. To describe a bug in an issue, write a minimal fake message that shows it.

## Commits

Use Conventional Commits: `feat: ...`, `fix: ...`, `docs: ...`, `test: ...`. Keep the subject to 50 characters. Make one change per commit, with its tests.
