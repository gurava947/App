# INChat

A local two-account messaging and social app built with React, TypeScript, Express, SQLite, Socket.IO, and WebRTC.

## Run two local apps

```bash
npm install
npm run dev:all
```

The command starts two Vite apps and one shared local API:

- App 1: `http://localhost:3001`
- App 2: `http://localhost:3002`
- Local API and realtime connection: `http://localhost:3005`

Sign in on each app with a different email to create the two local demo accounts. The same email returns to its existing account. Open **Find people** to send a connection request; the recipient must accept before a chat or call is available. Requests and accepted connections are shared between both apps and persist separately from messages and call history.

Messages, call logs, profiles, connection requests, accepted connections, posts/Reels, updates, notes, chat preferences, and uploaded files persist locally in `data/inchat.sqlite` and `data/uploads/`. **Settings → Clear messages and call history** deletes conversations and calls but intentionally keeps profiles and accepted connections. To start over completely, stop the server and remove the local database and uploads yourself; this deletes local app data.

Voice and video calls use WebRTC peer-to-peer media over the local connection. Both accounts must be online, and each user must allow microphone access (and camera access for video). Calls need a modern browser that supports WebRTC and media devices; audio/video is not relayed through an external service.

The app also supports chat attachments, contacts, polls, events, one-time and consent-based expiring live location, read markers, per-chat themes, emoji selection, and sharing saved posts/reels (including playable video) directly into accepted chats. The Reels feed supports video uploads, likes, comments, reposts, saves, and sharing. Call-history entries provide audio and video call-back options; on touch screens, an edge swipe returns from an open conversation. 24-hour updates/notes, notifications, and dark mode are also available. Uploads are limited to 25 MB per file. Maps and AI-provider features are not configured; location is shown as coordinates and AI controls remain gated.

## Container build

The app can be built as one same-origin web/API/Socket.IO container. SQLite and uploaded media are stored under `/data`; keep that path on a persistent volume when hosting the container.

```bash
docker compose up --build
```

Open `http://localhost:3005`. Compose creates a named `inchat-data` volume so the database and uploads survive container replacement. For production, configure `INCHAT_ADMIN_EMAILS` as a comma-separated list of administrator account emails, set a strong `INCHAT_ADMIN_SETUP_TOKEN`, and provide `RESEND_API_KEY`, `INCHAT_EMAIL_FROM`, and `INCHAT_PUBLIC_URL` in the host's secret/configuration settings. `INCHAT_PUBLIC_URL` must be the canonical public HTTPS app URL; it is used for email links and is never inferred from request headers. Resend must be configured with a verified sender domain before email verification and password recovery can work. If the service is behind a trusted reverse proxy, set `INCHAT_TRUST_PROXY_HOPS` to the exact number of trusted proxy hops (only when the proxy overwrites forwarded headers); it defaults to `0`. A new configured admin account cannot be claimed without the setup token; after setup, it uses its password. Without a configured admin, shared storage inspection and global clearing are unavailable. Production accounts use passwords of at least 12 characters; password hashes are stored with scrypt and sessions use HttpOnly, SameSite cookies. API and Socket.IO identity is derived from the session, not the user ID supplied by the browser.

## Vercel frontend with a persistent API

`vercel.json` builds and serves the Vite frontend. The Vercel project must set `VITE_API_ORIGIN` to the HTTPS origin of the API service (for example, `https://api.example.com`, with no path). The Vercel build deliberately fails if this value is missing. This public URL is embedded in the frontend bundle; never put passwords or private keys in `VITE_` variables.

Vercel does not host this app's durable SQLite database, uploaded files, or long-running Socket.IO server. Deploy the existing `Dockerfile` to a separate Node/Docker host that supports WebSockets and a persistent `/data` volume. Then configure these API-host settings:

- `INCHAT_PUBLIC_URL`: exact Vercel/custom frontend HTTPS URL used in email links.
- `INCHAT_ALLOWED_ORIGINS`: comma-separated, exact HTTPS frontend origins, including any Vercel Preview origins that need access. Wildcards are rejected.
- `INCHAT_COOKIE_SAME_SITE`: use `None` for a cross-site frontend/API pair; cookies are then `Secure` in production. For reliable browser authentication, prefer frontend and API custom domains under the same registrable domain and keep `Lax`.
- `INCHAT_TRUST_PROXY_HOPS`: exact trusted proxy count for the API host.
- Keep `/data` on a durable volume and configure the email/admin settings from the container section above.

Local development keeps using the Vite `/api` and Socket.IO proxies when `VITE_API_ORIGIN` is empty. The production frontend uses the configured API origin for API calls, uploads, media, chat events, and call signaling.

## Production limitations

This is a hardened deployment foundation, **not yet production-ready for public users**:

- Production sign-up requires Resend configuration and a verified sending domain. Until those host settings are provisioned and tested, public sign-up and password recovery intentionally remain unavailable.
- Authentication endpoints have per-email throttling; add hosting-edge abuse controls and monitor provider limits before opening registration broadly.
- Calls have no STUN/TURN configuration, so peer-to-peer calls may fail across NATs, carrier networks, or restrictive firewalls.
- Production hosting must provide HTTPS, a durable `/data` volume, backups, and monitoring. Vercel serves only the frontend; the Express API, SQLite database, media files, and Socket.IO signaling must stay on the separate persistent API host described above.
- TURN remains deferred. No provider has been provisioned and no deployment has been started; the current budget remains ₹0.

Do not paste secret values into chat or commit them. Configure provider credentials only in the hosting platform's secret settings after the provider and cost are approved.

To start only one local part, use `npm run dev`, `npm run dev:secondary`, or `npm run dev:server`. The SQLite database is created empty on the first run. Desktop notifications require browser permission. Local demo login does not require passwords; the production container does. Node.js 22.5 or newer is required for the built-in SQLite module.

## Build

```bash
npm run build
```

Run the auth and authorization integration tests with:

```bash
npm test
```
