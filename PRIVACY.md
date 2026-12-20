# Privacy Policy

The Jellyfin Cast Web Receiver maintained by TinkerNorth is designed to operate with **zero telemetry and zero tracking**.

## What Data Is Handled

When you cast media from a Jellyfin client to a Google Cast device running this receiver:

- **Jellyfin server URL and access token**: Sent directly from your Jellyfin sender app to your Cast device over your local Cast session so the receiver can authenticate with **your** Jellyfin server, fetch media streams, and report playback progress back to your server.
- **Playback state and metadata**: Held only in memory on the Cast device for the duration of the active Cast session. A sanitized 20-entry on-device diagnostic event trail (timestamps and event codes such as `DirectPlay` / `Transcode` / `ws: connected` — strictly excluding URLs, credentials, and media titles) is stored locally in `localStorage` on the Cast device so post-crash Nerd Stats / Error Cards remain diagnosable without retaining viewing history.

## Companion Settings Page (`/settings.html`)

The optional `/settings.html` companion app is 100% client-side and runs entirely in your browser:

- **Direct browser-to-server requests**: Your Jellyfin server URL, username and password, Quick Connect secret, and access tokens are sent directly from your browser to **your** Jellyfin server — never to TinkerNorth or any intermediary.
- **Automatic session sign-out**: Temporary sessions created via username/password or Quick Connect are automatically signed out on your Jellyfin server via `POST /Sessions/Logout` after saving your preferences or disconnecting. User-supplied access tokens are kept only in browser memory for the active page session and cleared when you disconnect or close the tab.
- **Optional reachability and admin setup checks**: Clicking **Check Cast Reachability** issues a direct `GET /System/Info/Public` request from your browser to your Jellyfin server. Administrator **Server Cast Receiver Setup** updates `CastReceiverApplications` directly on your Jellyfin server via `/System/Configuration`.
- **Zero credential persistence**: Credentials, tokens, passwords, and server addresses are never saved to cookies, `localStorage`, `sessionStorage`, or external storage, and nothing is ever transmitted to TinkerNorth. Only your non-sensitive UI theme (`tinkernorth-settings-theme`) and language preference (`tinkernorth-settings-locale`) are saved locally in your browser's `localStorage`.

## What Data Is NOT Collected

- TinkerNorth does **not** operate any backend service for this receiver.
- This receiver does **not** collect analytics, crash telemetry, usage metrics, or advertising identifiers.
- This receiver does **not** transmit your Jellyfin server address, credentials, or viewing history to TinkerNorth or any third party.
- Credentials are never persisted to cookies, `localStorage`, or external storage by this application.

## Third-Party Runtime Services

- **Static hosting (AWS S3 + CloudFront)**: When using the hosted receiver at `https://jellyfin-cast.tinkernorth.com/`, your Cast device downloads the static HTML/JS/CSS bundle from AWS CloudFront (with access logging disabled and strict HTTP security headers enforced; see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)). You can eliminate even this static fetch by self-hosting `dist/` on your own HTTPS server.
- **Google Cast Receiver SDK**: The receiver loads Google's official Cast Application Framework Web Receiver runtime (`www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js`), which operates under Google's Cast platform terms and privacy policy.

## Contact

For privacy questions or concerns, contact `security@tinkernorth.com`.
