# Security Policy

## Supported Versions

Security fixes are provided for the latest tagged release on `master`.

| Version               | Supported |
| --------------------- | --------- |
| Latest `v2.x` release | Yes       |
| `< 2.0.0`             | No        |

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

This repository enforces automated supply-chain and static security checks on every pull request, push to `master`, weekly schedule, and release tag:

- **Action SHA pinning**: All GitHub Actions references are pinned to 40-character commit SHAs and validated by `scripts/check-action-pins.sh`.
- **Static analysis**: GitHub CodeQL (`javascript-typescript`, `security-extended` and `security-and-quality` query suites).
- **Dependency scanning**: OSV-Scanner against `package-lock.json` plus GitHub Dependency Review blocking high-severity introductions on PRs, and weekly Dependabot updates.
- **Expiring allowlist policy**: Temporary CVE exceptions in `.security/allowlist.yaml` must specify an owner, justification, and expiration date (max 90 days) enforced in CI.
- **Secret scanning**: Gitleaks scans the full git history on every CI run and release.
- **Release integrity**: Every tagged release publishes `SHA256SUMS.txt` and a CycloneDX SBOM (`*.cdx.json`) alongside the built receiver archive.
