# Third-Party Software and Attributions

This project is licensed under the GNU General Public License v2.0 or later ([`LICENSE.md`](LICENSE.md)).

## Upstream Project

- **Jellyfin Cast Web Receiver** ([`jellyfin/jellyfin-chromecast`](https://github.com/jellyfin/jellyfin-chromecast)) — Licensed under GPL-2.0-or-later. This repository is a fork maintained by TinkerNorth and preserves all upstream GPL-2.0 license terms and git commit history.
- **Jellyfin Branding Assets** — Jellyfin branding vector SVGs are inlined in `src/index.html` and `src/settings.html`, alongside rating and watched-status icons under `src/img/` (`check.svg`, `fresh.svg`, `rotten.svg`, `stars.svg`), originating from the Jellyfin project.

## Runtime Dependencies

This application ships with **zero runtime npm dependencies**.

| Component                                                | Source                                                                                                    | License                                               |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Google Cast Application Framework (CAF) Web Receiver SDK | Loaded at runtime from `https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js` | Google Cast SDK Additional Developer Terms of Service |

## Development, Build, and Security Tooling

Every tagged GitHub Release publishes **two** CycloneDX Software Bill of Materials alongside `SHA256SUMS.txt` and SLSA build provenance attestations:

- **Runtime SBOM (`jellyfin-chromecast-<version>.cdx.json`)**: Generated with `npm sbom --sbom-format=cyclonedx --omit=dev`, documenting that the shipped receiver bundle has **zero** runtime npm dependencies.
- **Full build-toolchain SBOM (`jellyfin-chromecast-<version>-full.cdx.json`)**: Generated with `npm sbom --sbom-format=cyclonedx`, enumerating the complete locked development, build, lint, and test dependency graph from `package-lock.json`.

### Direct Development Dependencies (`package.json`)

| Package                             | Role                                              | License      |
| ----------------------------------- | ------------------------------------------------- | ------------ |
| `@eslint/js`                        | Core ESLint JavaScript rule presets               | MIT          |
| `@playwright/test`                  | Real-Chromium end-to-end test runner              | Apache-2.0   |
| `@types/chromecast-caf-receiver`    | TypeScript definitions for Google Cast CAF v3 SDK | MIT          |
| `@types/node`                       | TypeScript definitions for Node.js APIs           | MIT          |
| `@vitest/coverage-v8`               | V8 code coverage provider for Vitest              | MIT          |
| `eslint`                            | JavaScript and TypeScript static linter           | MIT          |
| `eslint-config-prettier`            | Disables ESLint rules that conflict with Prettier | MIT          |
| `eslint-import-resolver-typescript` | TypeScript path resolver for `import-x`           | ISC          |
| `eslint-plugin-import-x`            | ES module import ordering and cycle detection     | MIT          |
| `eslint-plugin-jsdoc`               | JSDoc comment syntax and completeness enforcement | BSD-3-Clause |
| `eslint-plugin-prettier`            | Runs Prettier formatting checks inside ESLint     | MIT          |
| `eslint-plugin-promise`             | Best-practice linting for JavaScript Promises     | ISC          |
| `globals`                           | Standard global identifier definitions for ESLint | MIT          |
| `happy-dom`                         | Lightweight DOM environment for Vitest unit tests | MIT          |
| `prettier`                          | Opinionated code and documentation formatter      | MIT          |
| `stylelint`                         | CSS static linter                                 | MIT          |
| `stylelint-config-standard`         | Standard CSS lint rule preset for Stylelint       | MIT          |
| `typescript`                        | TypeScript compiler and strict type checker       | Apache-2.0   |
| `typescript-eslint`                 | TypeScript parser and type-aware ESLint rules     | MIT          |
| `vite`                              | Production bundler and local development server   | MIT          |
| `vitest`                            | Unit and integration test framework               | MIT          |

### CI and Supply-Chain Security Tooling

| Tool / Action                      | Role                                                                             | License                            |
| ---------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------- |
| `PyYAML`                           | YAML parsing for `.security/allowlist.yaml` expiry checks                        | MIT                                |
| `ruff`                             | Python linting and formatting for repository verification scripts                | MIT                                |
| `mypy`                             | Strict static type checking for repository verification scripts                  | MIT                                |
| `OSV-Scanner`                      | Dependency vulnerability scanning against `package-lock.json`                    | Apache-2.0                         |
| `Gitleaks`                         | Full git history secret scanning                                                 | MIT                                |
| `CodeQL` (`github/codeql-action`)  | Semantic static security analysis (`javascript-typescript`, `python`, `actions`) | GitHub CodeQL Terms and Conditions |
| `actions/dependency-review-action` | Blocks pull requests introducing high-severity CVEs                              | MIT                                |
| `actions/attest-build-provenance`  | Signed SLSA Build L2+ provenance attestations for releases                       | MIT                                |
