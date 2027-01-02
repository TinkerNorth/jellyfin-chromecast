# Production Hosting & Google Cloud Deployment

`https://jellyfin-cast.tinkernorth.com/` (Cast Receiver App ID `B6A716E6`) is hosted on **Google Cloud Storage (Montréal) + Cloudflare** (project `tinkernorth-web`), deployed keylessly from GitHub Actions via Direct Workload Identity Federation (OIDC).

## Architecture

```mermaid
flowchart LR
    Cast["Chromecast / Browser"] -->|HTTPS HTTP/2+3| CF["Cloudflare (Cloud Connector + Rules)"]
    CF -->|HTTPS Origin| GCS["GCS Bucket (tinkernorth-web-jellyfin-cast-tinkernorth-com)"]
    GHA["GitHub Actions (environment: production)"] -->|Direct WIF OIDC| WIF["GCP Workload Identity Pool (github)"]
    WIF -->|gcloud storage rsync| GCS
```

### Infrastructure Inventory (`tinkernorth-web` + Cloudflare)

| Resource                       | Identifier / Value                                                                     | Notes                                                                                                       |
| ------------------------------ | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **Cloudflare Zone**            | `tinkernorth.com`                                                                      | Proxied `jellyfin-cast.tinkernorth.com` fronted by Cloudflare Universal SSL, TLS 1.2+, and HTTP/2+3         |
| **GCS Bucket**                 | `tinkernorth-web-jellyfin-cast-tinkernorth-com` (`northamerica-northeast1`, Montréal)  | Uniform bucket-level access; `roles/storage.legacyObjectReader` for `allUsers` (read-only, listing refused) |
| **Cloud Connector Rule**       | `jellyfin-cast.tinkernorth.com` → `tinkernorth-web-jellyfin-cast-tinkernorth-com`      | Routes requests to Montréal GCS bucket                                                                      |
| **URL Rewrite Rules**          | `folder_index` + `jellyfin_cast_settings`                                              | Serves `/` → `/index.html`, and `/settings` and `/settings/` → `/settings.html`                             |
| **Response Header Rules**      | `jellyfin_cast` + `jellyfin_cast_settings`                                             | Enforces receiver CSP on default/`/assets/*` and strict `style-src 'self'` on `/settings*`                  |
| **Cache Rules**                | `respect_origin`                                                                       | Follows per-object `Cache-Control` (`immutable` on `/assets/*`, `no-cache` on HTML entrypoints)             |
| **Workload Identity Provider** | `projects/409370261080/locations/global/workloadIdentityPools/github/providers/github` | Direct WIF OIDC trusted strictly by `TinkerNorth` org ID `26031536`, repo ID `1494119590`, `production` env |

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
    - `/`, `/index.html`, `/settings`, `/settings.html`: `no-cache` (Cloudflare revalidates on origin ETag with no separate cache-purge step).

## CI/CD & Emergency Rollback

- **GitHub Environment (`production`)**: Locked by custom deployment policies to `branch:master` and `tag:v*` only (PR branches cannot authenticate to the GCP Workload Identity Pool). Stores non-secret variables `GCP_PROJECT_ID`, `GCP_WIF_PROVIDER`, and `GCP_GCS_BUCKET`.
- **Release ([release.yml](../.github/workflows/release.yml))**: Tagging `vX.Y.Z` runs security gates, 100% coverage, Playwright Chromium E2E, SLSA Build L2+ provenance attestation, then authenticates directly to Google Cloud via OIDC Workload Identity and syncs `dist/` to GCS with atomic non-deleting-first asset upload and split `Cache-Control`. Prerelease tags (`-`) never deploy to production.
- **Emergency Rollback ([rollback.yml](../.github/workflows/rollback.yml))**: Manual `workflow_dispatch` on `master` downloads an immutable stable release `.zip` and `SHA256SUMS.txt` from GitHub Releases, verifies the SHA-256 checksum and SLSA attestation, and syncs the verified archive straight to GCS with split `Cache-Control`.

## Enabling Live TV Remote & Live Preview on Jellyfin 10.10–12.4 (`/socket` Reverse-Proxy Snippet)

Browsers' `WebSocket` API cannot attach custom HTTP request headers (`Authorization`). When the Chromecast receiver opens `/socket?ApiKey=...&deviceId=...&client=Chromecast&device=...&version=...`, Jellyfin 10.10–12.4's `AuthorizationContext.cs` authenticates via `?ApiKey=` and ignores `?deviceId=` on `/socket` upgrades — attaching the shared-token WebSocket to the Cast sender's session instead of the Chromecast's session and leaving the Chromecast session with `SupportsRemoteControl: false`.

Without a reverse-proxy `/socket` rule, playback and **Save to Jellyfin** (`DisplayPreferences`) still work normally, and `/settings.html` gracefully displays active Chromecast sessions in **read-only live status mode** (showing live Now Playing, PlayMethod, and TranscodeReasons while disabling WebSocket-dependent remote controls).

To bind the Chromecast WebSocket directly to the TV's own session (`SupportsRemoteControl: true`) and unlock full Live TV Remote & Live Preview, add this hardened `location = /socket` block in **nginx** (or **Nginx Proxy Manager** under _Advanced → Custom Nginx Configuration_, replacing `http://127.0.0.1:8096` with `$forward_scheme://$server:$port`):

```nginx
location = /socket {
    # Preserve any caller-supplied Authorization header (native Jellyfin clients)
    set $jf_ws_auth $http_authorization;

    # Synthesize MediaBrowser Authorization ONLY when Authorization is absent
    # and client=Chromecast, validating all query parameters against strict
    # RFC 3986 safe characters (preventing header, quote, whitespace, or CRLF injection).
    set $jf_ws_ok "";
    if ($http_authorization = "") {
        set $jf_ws_ok "${jf_ws_ok}A";
    }
    if ($arg_client = "Chromecast") {
        set $jf_ws_ok "${jf_ws_ok}C";
    }
    if ($arg_ApiKey ~ "^[A-Za-z0-9._~%-]+$") {
        set $jf_ws_ok "${jf_ws_ok}K";
    }
    if ($arg_deviceId ~ "^[A-Za-z0-9._~%-]+$") {
        set $jf_ws_ok "${jf_ws_ok}I";
    }

    set $jf_ws_dev "Chromecast";
    if ($arg_device ~ "^[A-Za-z0-9._~%-]+$") {
        set $jf_ws_dev $arg_device;
    }

    set $jf_ws_ver "1.0.0";
    if ($arg_version ~ "^[A-Za-z0-9._~%-]+$") {
        set $jf_ws_ver $arg_version;
    }

    if ($jf_ws_ok = "ACKI") {
        set $jf_ws_auth 'MediaBrowser Client="Chromecast", Device="$jf_ws_dev", DeviceId="$arg_deviceId", Version="$jf_ws_ver", Token="$arg_ApiKey"';
    }

    proxy_pass http://127.0.0.1:8096;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Authorization $jf_ws_auth;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
}
```

Security properties of this rule:

- **Narrow activation**: Runs only when `$http_authorization = ""` and `$arg_client = "Chromecast"`; existing `Authorization` headers from native Jellyfin apps pass through untouched, and non-Chromecast requests without an `Authorization` header omit `Authorization` upstream.
- **Injection-proof validation**: `$arg_ApiKey`, `$arg_deviceId`, `$arg_device`, and `$arg_version` are each validated against `^[A-Za-z0-9._~%-]+$` (RFC 3986 unreserved + percent-encoding characters only), blocking quotes, spaces, commas, control characters, and CRLF sequences.

If your Jellyfin server is hosted under a subpath (e.g. `/jellyfin`), match `location = /jellyfin/socket` instead of `location = /socket`.

## Operational Note: RFC 8659 CNAME-to-`github.io` CAA Gotcha

When migrating a custom subdomain away from GitHub Pages (`CNAME tinkernorth.github.io`) to CloudFront without downtime, requesting a single-hostname ACM certificate while the `CNAME` still points to `tinkernorth.github.io` fails with `CAA_ERROR` because RFC 8659 requires ACM to follow the `CNAME` to `github.io` (whose CAA records do not authorize `amazon.com`). Using the apex-validated wildcard certificate `*.tinkernorth.com` (authorized by `tinkernorth.com.`'s `0 issuewild "amazon.com"` CAA record) enables full pre-cutover CloudFront verification and atomic Route53 `CNAME → A/AAAA ALIAS` cutover with zero downtime.
