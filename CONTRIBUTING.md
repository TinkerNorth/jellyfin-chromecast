# Contributing to Jellyfin Cast Web Receiver

Thank you for your interest in contributing. This repository follows TinkerNorth engineering standards: small pure modules, immutable data flow, empirical testing, strict static analysis, and transparent supply-chain practices.

## Prerequisites

- **Node.js 24+** (matching `.nvmrc`)
- **Python 3.12+** (for repository consistency and security helper scripts)
- **Playwright Chromium** (installed via `npx playwright install chromium` for E2E tests)
- Optional local security scanners: `osv-scanner` and `gitleaks`

## Local Setup

```sh
git clone https://github.com/TinkerNorth/jellyfin-chromecast.git
cd jellyfin-chromecast
npm ci
npm run hooks:install
```

Installing git hooks configures `core.hooksPath=.githooks`, running Prettier, ESLint, TypeScript, Stylelint, action-pin lint, allowlist expiry checks, and `CHANGELOG.md` validation on every commit.

## Coding Standards

- **Immutability by default**: Keep domain state (`PlaybackSession`, `PlaybackQueue`, view state, stream info) immutable and frozen (`Object.freeze`). Never mutate Jellyfin SDK DTOs in place.
- **Small, single-responsibility modules**: Place pure decision and formatting logic in `src/playback/` or `src/ui/`, and keep side-effectful CAF/DOM/network coordination thin in `src/cast/` and `src/components/`.
- **Tests instead of comments**: Express invariants and edge cases through clear, descriptive unit and integration tests rather than inline commentary. Keep JSDoc annotations accurate on exported and declared functions as enforced by ESLint.
- **Strict static checks**:
    - Formatting is enforced via Prettier (`npm run format` / `npm run format:check`).
    - ESLint runs with `--max-warnings=0` and disallows explicit `any`.
    - TypeScript compiles cleanly with `strict: true` (`npm run lint:ts`).
    - CSS is validated with Stylelint (`npm run lint:css`).
- **Coverage thresholds**: All pull requests must satisfy the Vitest V8 coverage thresholds configured in `vitest.config.ts`.

## Verification Commands

| Command                                  | Purpose                                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------------ |
| `npm run format`                         | Auto-format all supported files with Prettier                                  |
| `npm run lint`                           | Run Prettier check, ESLint (`--max-warnings=0`), `tsc --noEmit`, and Stylelint |
| `npm run test`                           | Run Vitest unit and integration tests                                          |
| `npm run test:coverage`                  | Run Vitest with V8 coverage report and enforced thresholds                     |
| `npm run build`                          | Build production `dist/` bundle via Vite                                       |
| `npm run check`                          | Run `lint`, `test:coverage`, and `build`                                       |
| `npm run test:e2e`                       | Run Playwright real-Chromium E2E tests against `dist/`                         |
| `sh scripts/ci-local.sh --quick`         | Fast local CI parity without E2E or external scanners                          |
| `sh scripts/ci-local.sh --allow-missing` | Full local CI parity (warns if `osv-scanner` or `gitleaks` are absent)         |

## Security & Supply-Chain Rules

- **Pinned GitHub Actions**: Every `uses:` entry in `.github/workflows/*.yml` must be pinned to a 40-character commit SHA followed by `# vX.Y.Z` (enforced by `scripts/check-action-pins.sh`).
- **Vulnerability allowlist**: Never add unreviewed vulnerability ignores. Any temporary exception in `.security/allowlist.yaml` requires all four fields (`cve`, specific `reason`, `owner`, and `expires` no more than 90 days out) plus maintainer review and a linked tracking issue.
- **Secret hygiene**: Never commit real tokens, API keys, or credentials. Full git history is scanned by Gitleaks on every PR, push, and release.

## Testing on Chromecast Hardware

1. Build the receiver (`npm run build`) and serve `dist/` over HTTPS (or deploy to a test branch/host).
2. Register your receiver URL in the [Google Cast SDK Developer Console](https://cast.google.com/publish/) and register your Chromecast's serial number as a test device (or publish the receiver).
3. Add your Cast Receiver Application ID to your Jellyfin server's `CastReceiverApplications` list and select it under **User Settings → Playback → Google Cast version**.
4. Open `chrome://inspect/#devices` in Chrome on the same network while casting to inspect live console logs, network requests, and DOM state on the Chromecast.

## Pull Requests

1. Fork the repository and create a feature or fix branch from `master`.
2. Add or update unit/integration/E2E tests covering your changes.
3. Add a brief note under `## [Unreleased]` in [`CHANGELOG.md`](CHANGELOG.md) for user-facing changes.
4. Run `sh scripts/ci-local.sh --allow-missing` and verify every check passes before opening your PR.

## Cutting a Release (Maintainers)

1. Move entries from `## [Unreleased]` into `## [X.Y.Z] - YYYY-MM-DD` in `CHANGELOG.md` and merge to `master`.
2. Verify `python3 scripts/check_version_consistency.py --tag vX.Y.Z` passes cleanly.
3. Create and push an annotated tag:
    ```sh
    git tag -a vX.Y.Z -m "Release vX.Y.Z"
    git push origin vX.Y.Z
    ```
4. GitHub Actions (`.github/workflows/release.yml`) automatically verifies security gates, builds the version-stamped bundle, runs E2E tests, deploys `dist/` to GitHub Pages, and publishes the GitHub Release with archive, CycloneDX SBOM, and `SHA256SUMS.txt`.
