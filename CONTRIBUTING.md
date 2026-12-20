# Contributing to Jellyfin Cast Web Receiver

Thank you for your interest in contributing. This repository follows TinkerNorth / Parchment engineering standards: small pure modules, immutable data flow, strict dependency injection, zero suppressions, empirical testing, and transparent supply-chain practices.

## Prerequisites

- **Node.js 24+** (matching `.nvmrc`)
- **Python 3.12+** with **PyYAML** (`pip install pyyaml`, required by `scripts/security-allowlist.py` during git hooks and local CI checks)
- **Playwright Chromium** (installed via `npx playwright install chromium` for E2E tests)
- Optional local security scanners: `osv-scanner` and `gitleaks`

## Local Setup

```sh
git clone https://github.com/TinkerNorth/jellyfin-chromecast.git
cd jellyfin-chromecast
npm ci
npm run hooks:install
```

Installing git hooks configures `core.hooksPath=.githooks`, running Prettier, ESLint, TypeScript, Stylelint, action-pin lint, allowlist expiry checks, zero-suppression checks, and `CHANGELOG.md` validation on every commit.

## Coding Standards

- **Immutability by default**: Keep domain state (`ReceiverState`, `PlaybackSession`, `PlaybackQueue`, view models, stream info) immutable and frozen (`Object.freeze`). Never mutate incoming Jellyfin DTOs.
- **Strict one-way layering & zero circular imports**: Keep pure logic in `src/domain/`, HTTP transport in `src/jellyfin/`, CAF adapters in `src/cast/`, DOM projection in `src/ui/`, and DI orchestration in `src/app/`. Circular imports are rejected by `import-x/no-cycle`.
- **Zero globals, zero static singletons, zero suppressions**: Inject dependencies through constructors/factories instead of reading `window.*` globals. Do not add `eslint-disable`, `stylelint-disable`, `shellcheck disable`, `@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`, `as any`, `noqa`, or `type: ignore` — enforced across source, tests, scripts, and workflows by `scripts/check_no_suppressions.py`.
- **Tests instead of comments**: Express invariants and edge cases through clear unit, integration, and E2E tests rather than inline commentary. Keep JSDoc annotations accurate on declared functions as enforced by ESLint.
- **Strict static checks**:
    - Formatting is enforced via Prettier (`npm run format` / `npm run format:check`).
    - ESLint runs `strictTypeChecked` with `--max-warnings=0`.
    - TypeScript compiles cleanly with `strict: true` and `ES2022` target (`npm run lint:ts`).
    - CSS is validated with Stylelint 18 (`npm run lint:css`).
- **Coverage thresholds**: All pull requests must satisfy the Vitest V8 coverage thresholds in `vitest.config.ts` (**100% statements, branches, functions, and lines** across all covered runtime modules).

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

1. Build the receiver (`npm run build`) and serve `dist/` over HTTPS.
2. Register your receiver URL in the [Google Cast SDK Developer Console](https://cast.google.com/publish/) and register your Chromecast's serial number as a test device (or publish the receiver).
3. Add your Cast Receiver Application ID to your Jellyfin server's `CastReceiverApplications` list and select it under **User Settings → Playback → Google Cast version**.
4. Open `chrome://inspect/#devices` in Chrome on the same network while casting to inspect live console logs, network requests, and DOM state on the Chromecast. **Note:** `chrome://inspect/#devices` only works on developer-registered test Cast Application IDs; Google Cast disables remote DevTools inspection on published production App IDs such as `B6A716E6`.

## Self-Hosting and Cloudflare Pages Deployment

- **GitHub Pages (default)**: `npm run build` outputs the static site to `dist/` (including `CNAME`).
- **Cloudflare Pages**: `src/public/_headers` is copied automatically to `dist/_headers` during `vite build`. It configures HTTP security headers (HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, and strict HTTP `Content-Security-Policy` with `frame-ancestors 'none'`) alongside split caching (`Cache-Control: no-cache` on HTML entrypoints and `public, max-age=31536000, immutable` on hashed `/assets/*`). GitHub Pages ignores `_headers` harmlessly, while Cloudflare Pages enforces it automatically when deploying `dist/`.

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
4. GitHub Actions (`.github/workflows/release.yml`) automatically verifies security gates, stamps `package.json` and `package-lock.json`, runs all checks and Playwright E2E tests, builds a reproducible release archive (`SOURCE_DATE_EPOCH` + deterministic `zip -X`), generates runtime and full build-toolchain CycloneDX SBOMs plus `SHA256SUMS.txt`, signs SLSA build provenance attestations (`actions/attest-build-provenance`), deploys `dist/` to GitHub Pages for stable tags, and publishes the GitHub Release.
5. **Prereleases**: Pushing a prerelease tag containing `-` (e.g., `v4.2.0-rc.1`) publishes a GitHub Pre-release with all verified assets and provenance attestations while **skipping** live GitHub Pages deployment so production App ID `B6A716E6` is never exposed to prerelease builds.

## Emergency Rollback (Maintainers)

If a production release introduces a critical regression on GitHub Pages, trigger `.github/workflows/rollback.yml` manually from the **Actions → Rollback Pages** tab with:

- `tag`: a prior stable SemVer tag (e.g., `v4.1.0`; prerelease tags are rejected)
- `reason`: a brief explanation logged to the workflow summary

The rollback workflow downloads the immutable `jellyfin-chromecast-<version>.zip` and `SHA256SUMS.txt` directly from the existing GitHub Release (read-only; historical releases are never modified), verifies the SHA-256 checksum, extracts `dist/`, and redeploys directly to GitHub Pages without running `npm ci` or security scanners that could delay recovery.
