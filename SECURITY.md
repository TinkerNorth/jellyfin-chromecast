# Security Policy

## Supported Versions

Security fixes are provided for the latest tagged release on `master`.

| Version               | Supported |
| --------------------- | --------- |
| Latest `v4.x` release | Yes       |
| `< 4.0.0`             | No        |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for suspected security vulnerabilities.

Instead, report vulnerabilities privately through either:

1. **GitHub Private Vulnerability Reporting**: [Report a vulnerability](https://github.com/TinkerNorth/jellyfin-chromecast/security/advisories/new)
2. **Email**: `security@tinkernorth.com`

Include as much detail as possible:

- Affected version or commit SHA
- Clear reproduction steps or proof-of-concept
- Potential impact (e.g., XSS on receiver origin, token leakage, CORS/SSRF abuse)
- Suggested remediation, if known

### Response Expectations

- **Acknowledgement**: within 72 hours
- **Triage and assessment**: within 7 days
- **Coordinated disclosure**: we work with reporters to ship a patched release and publish an advisory before public disclosure.

## Security Controls

This repository enforces automated supply-chain, static, and runtime security practices on every pull request, push to `master`, weekly schedule, and release tag:

- **Zero runtime npm dependencies & scoped authentication**: Production code ships with zero runtime npm packages and uses native browser `fetch()` with `Authorization: MediaBrowser` headers scoped strictly to the authenticated Jellyfin server origin across all REST API calls, HLS manifests/segments/captions, and Trickplay preview tiles. Progressive DirectPlay/DirectStream `<video>` URLs and WebSocket handshakes pass `?ApiKey=` (compatible with Jellyfin 10.x and 12.x strict authorization) because browser HTMLMediaElement, WebSocket, and Google Cast CAF do not support custom HTTP request headers on those transports.
- **No external asset requests**: Zero Google Fonts or third-party trackers; only the official Google Cast CAF v3 Web Receiver SDK (`https://www.gstatic.com`) and its bundled Shaka Player runtime (`https://ajax.googleapis.com`) are permitted over explicit `https://` on the receiver page (`/settings.html` loads no third-party scripts at all).
- **Content Security Policy & HTTP security headers**: Both `src/index.html` and `src/settings.html` enforce strict `<meta name="referrer" content="no-referrer">` and `<meta http-equiv="Content-Security-Policy">` policies. In addition, `src/public/_headers` (copied into `dist/_headers`) provides Cloudflare Pages HTTP security and split-caching headers — including HSTS (`max-age=63072000; includeSubDomains; preload`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, `Cache-Control: no-cache` on HTML entrypoints, `Cache-Control: public, max-age=31536000, immutable` on hashed `/assets/*`, and HTTP `Content-Security-Policy` with `frame-ancestors 'none'` — and is ignored harmlessly on GitHub Pages.
- **Action SHA pinning**: All GitHub Actions references are pinned to 40-character commit SHAs and validated by `scripts/check-action-pins.sh`.
- **Zero lint/type suppressions**: `scripts/check_no_suppressions.py` enforces zero `eslint-disable`, `stylelint-disable`, `shellcheck disable`, `@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`, `as any`, `noqa`, or `type: ignore` escape hatches across source, tests, scripts, and workflows.
- **Static analysis**: GitHub CodeQL (`javascript-typescript`, `security-extended` and `security-and-quality` query suites).
- **Dependency scanning & supply-chain cooldown**: OSV-Scanner against `package-lock.json`, GitHub Dependency Review blocking high-severity PR introductions, and weekly grouped Dependabot updates with a 7-day npm release cooldown (`cooldown.default-days: 7`) to buffer against newly published compromised packages.
- **Expiring allowlist policy**: Temporary CVE exceptions in `.security/allowlist.yaml` must specify an owner, justification, and expiration date (max 90 days) enforced in CI.
- **Secret scanning**: Gitleaks scans the full git history on every CI run and release.
- **Release integrity & SLSA provenance**: Every tagged release builds a reproducible archive (`SOURCE_DATE_EPOCH` timestamp normalization and deterministic sorted `zip -X`) and publishes `SHA256SUMS.txt`, both runtime (`*.cdx.json`, `--omit=dev`) and full build-toolchain (`*-full.cdx.json`) CycloneDX SBOMs, and signed SLSA Build L2+ provenance attestations (`actions/attest-build-provenance`) covering the release archive and `SHA256SUMS.txt`.
- **Prerelease production guard & emergency rollback**: `.github/workflows/release.yml` skips GitHub Pages deployment for prerelease tags containing `-` (such as `v4.2.0-rc.1`), publishing them as GitHub Pre-releases without exposing live production Cast App ID `B6A716E6` to unstable builds. For urgent production recovery, `.github/workflows/rollback.yml` downloads a prior stable release's immutable archive and `SHA256SUMS.txt`, verifies the SHA-256 digest, and redeploys straight to GitHub Pages without rebuilding or mutating historical release assets.
