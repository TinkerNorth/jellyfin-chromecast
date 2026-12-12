# Third-Party Software and Attributions

This project is licensed under the GNU General Public License v2.0 or later ([`LICENSE.md`](LICENSE.md)).

## Upstream Project

- **Jellyfin Cast Web Receiver** ([`jellyfin/jellyfin-chromecast`](https://github.com/jellyfin/jellyfin-chromecast)) — Licensed under GPL-2.0-or-later. This repository is a fork maintained by TinkerNorth and preserves all upstream GPL-2.0 license terms and git commit history.
- **Jellyfin Branding Assets** — Included SVG and PNG assets under `src/img/` originate from the Jellyfin project.

## Runtime Dependencies

This application ships with **zero runtime npm dependencies**.

| Component                                                | Source                                                                                                    | License                                               |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Google Cast Application Framework (CAF) Web Receiver SDK | Loaded at runtime from `https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js` | Google Cast SDK Additional Developer Terms of Service |

## Development, Build, and Security Tooling

A CycloneDX Software Bill of Materials (`jellyfin-chromecast-<version>.cdx.json`) is published with every tagged GitHub Release. Development and verification tooling includes Vite, TypeScript, Vitest, `@vitest/coverage-v8`, Happy DOM, Playwright, ESLint, `typescript-eslint`, `eslint-plugin-import-x`, Prettier, and Stylelint, along with GitHub Actions security tooling (OSV-Scanner, Gitleaks, and CodeQL).
