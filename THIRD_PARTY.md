# Third-Party Software and Attributions

This project is licensed under the GNU General Public License v2.0 or later ([`LICENSE.md`](LICENSE.md)).

## Upstream Project

- **Jellyfin Cast Web Receiver** ([`jellyfin/jellyfin-chromecast`](https://github.com/jellyfin/jellyfin-chromecast)) — Licensed under GPL-2.0-or-later. This repository is a fork maintained by TinkerNorth and preserves all upstream GPL-2.0 license terms and git commit history.
- **Jellyfin Branding Assets** — Included SVG icons (`src/img/logo.svg`, `src/img/banner.svg`) originate from the Jellyfin project.

## Runtime Dependencies

| Component                                                | Source                                                                                            | License                                               |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `@jellyfin/sdk`                                          | [jellyfin/jellyfin-sdk-typescript](https://github.com/jellyfin/jellyfin-sdk-typescript)           | MPL-2.0                                               |
| Google Cast Application Framework (CAF) Web Receiver SDK | Loaded at runtime from `www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js` | Google Cast SDK Additional Developer Terms of Service |

## Development, Build, and Security Tooling

Full transitive runtime dependency metadata is published as a CycloneDX Software Bill of Materials (`jellyfin-chromecast-<version>.cdx.json`) with every tagged GitHub Release. Development dependencies include Vite, TypeScript, Vitest, `@vitest/coverage-v8`, Happy DOM, Playwright, ESLint, `typescript-eslint`, Prettier, and Stylelint, along with GitHub Actions security tooling (OSV-Scanner, Gitleaks, and CodeQL).
