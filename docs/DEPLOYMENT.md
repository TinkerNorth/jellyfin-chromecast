# Production Hosting & AWS Deployment

`https://jellyfin-cast.tinkernorth.com/` (Cast Receiver App ID `B6A716E6`) is hosted on **AWS S3 + CloudFront + ACM + Route53** in the personal TinkerNorth AWS account (`525440701039`, `us-east-1`), deployed keylessly from GitHub Actions via OIDC.

## Architecture

```mermaid
flowchart LR
    Cast["Chromecast / Browser"] -->|HTTPS HTTP/2+3| CF["CloudFront (E1VBYT4O0JB51F)"]
    CF -->|SigV4 OAC| S3["Private S3 Bucket (jellyfin-cast-tinkernorth-525440701039)"]
    GHA["GitHub Actions (environment: production)"] -->|OIDC AssumeRoleWithWebIdentity| IAM["IAM Role (jellyfin-cast-github-deploy)"]
    IAM -->|s3 sync + CreateInvalidation| S3
    IAM --> CF
```

### AWS Resource Inventory (Account `525440701039`)

| Resource                               | Identifier / Value                                                                    | Notes                                                                                                                                 |
| -------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Route53 Hosted Zone**                | `Z2MLE0CB4LP53` (`tinkernorth.com.`)                                                  | `A` + `AAAA` ALIAS records for `jellyfin-cast.tinkernorth.com.` → `d1035w7niok8pc.cloudfront.net.`                                    |
| **Private S3 Bucket**                  | `jellyfin-cast-tinkernorth-525440701039` (`us-east-1`)                                | All Public Access blocked, `BucketOwnerEnforced`, SSE-S3 (`AES256`), TLS-only + CloudFront OAC `AWS:SourceArn` bucket policy          |
| **ACM Certificate**                    | `arn:aws:acm:us-east-1:525440701039:certificate/208932b8-268f-4347-8c42-651d1f378b8b` | Wildcard `*.tinkernorth.com` (`us-east-1`, DNS-validated via apex Route53 CNAME)                                                      |
| **CloudFront Distribution**            | `E1VBYT4O0JB51F` (`d1035w7niok8pc.cloudfront.net`)                                    | `PriceClass_100`, `http2and3`, IPv6, `TLSv1.2_2021` (Chrome 90 Chromecast Ultra compatible), `DefaultRootObject: index.html`          |
| **Origin Access Control**              | `E2J3DRPRQYIU0R` (`jellyfin-cast-s3`)                                                 | SigV4 always-sign S3 OAC                                                                                                              |
| **CloudFront Function**                | `jellyfin-cast-uri-rewrite` (`cloudfront-js-2.0`)                                     | `viewer-request` rewrite `/settings` and `/settings/` → `/settings.html`                                                              |
| **Response Headers Policy (Receiver)** | `28376d02-4655-4151-aaa8-63867642c29d` (`jellyfin-cast-receiver-headers`)             | Applied to default `*` and `/assets/*`                                                                                                |
| **Response Headers Policy (Settings)** | `8fb02b1a-913d-4b97-a1b4-d3916f68fe5a` (`jellyfin-cast-settings-headers`)             | Applied to `/settings`, `/settings/`, `/settings.html` (`style-src 'self'`)                                                           |
| **IAM OIDC Provider**                  | `arn:aws:iam::525440701039:oidc-provider/token.actions.githubusercontent.com`         | Audience `sts.amazonaws.com`                                                                                                          |
| **IAM Deploy Role**                    | `arn:aws:iam::525440701039:role/jellyfin-cast-github-deploy`                          | Trusted strictly by GitHub's immutable OIDC subject `repo:TinkerNorth@26031536/jellyfin-chromecast@1494119590:environment:production` |

## Enforced HTTP Security & Caching Headers

Every response enforces exact parity with [src/public/_headers](../src/public/_headers):

- **Global headers**:
    - `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`
    - `X-Content-Type-Options: nosniff`
    - `X-Frame-Options: DENY`
    - `Referrer-Policy: no-referrer`
    - `Permissions-Policy: camera=(), geolocation=(), microphone=(), payment=(), usb=()`
    - `Cross-Origin-Opener-Policy: same-origin`
- **Per-path Content-Security-Policy**:
    - `/` & `/index.html` & `/assets/*`: permits CAF (`https://www.gstatic.com`), Shaka (`https://ajax.googleapis.com`), critical inline boot style, and user-selected Jellyfin media/WebSocket origins, with `frame-ancestors 'none'`, `object-src 'none'`, and `form-action 'none'`.
    - `/settings` & `/settings.html`: strict `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' http: https:; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'`.
- **Split `Cache-Control`**:
    - `assets/*`: `public, max-age=31536000, immutable` (content-hashed Vite chunks).
    - `/`, `/index.html`, `/settings`, `/settings.html`: `no-cache`, plus CloudFront invalidation on every release or rollback.

## CI/CD & Emergency Rollback

- **GitHub Environment (`production`)**: Locked by custom deployment policies to `branch:master` and `tag:v*` only (PR branches cannot assume the AWS OIDC role). Stores non-secret variables `AWS_DEPLOY_ROLE_ARN`, `AWS_S3_BUCKET`, and `AWS_CLOUDFRONT_DISTRIBUTION_ID`.
- **Release ([release.yml](../.github/workflows/release.yml))**: Tagging `vX.Y.Z` runs security gates, 100% coverage, Playwright Chromium E2E, SLSA Build L2+ provenance attestation, then assumes `jellyfin-cast-github-deploy` via OIDC, syncs `dist/` to S3 with split `Cache-Control`, and invalidates HTML entrypoints on CloudFront. Prerelease tags (`-`) never deploy to production.
- **Emergency Rollback ([rollback.yml](../.github/workflows/rollback.yml))**: Manual `workflow_dispatch` on `master` downloads an immutable stable release `.zip` and `SHA256SUMS.txt` from GitHub Releases, verifies the SHA-256 checksum, syncs the verified archive straight to S3, and invalidates CloudFront HTML entrypoints.

## Operational Note: RFC 8659 CNAME-to-`github.io` CAA Gotcha

When migrating a custom subdomain away from GitHub Pages (`CNAME tinkernorth.github.io`) to CloudFront without downtime, requesting a single-hostname ACM certificate while the `CNAME` still points to `tinkernorth.github.io` fails with `CAA_ERROR` because RFC 8659 requires ACM to follow the `CNAME` to `github.io` (whose CAA records do not authorize `amazon.com`). Using the apex-validated wildcard certificate `*.tinkernorth.com` (authorized by `tinkernorth.com.`'s `0 issuewild "amazon.com"` CAA record) enables full pre-cutover CloudFront verification and atomic Route53 `CNAME → A/AAAA ALIAS` cutover with zero downtime.
