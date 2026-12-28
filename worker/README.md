# Room Rise multiplayer Worker

This Cloudflare Worker provides room creation, WebSocket transport, and authoritative room-tier isolation. It does not issue accounts or verify a person's age. A trusted account/age-verification service must issue the signed HS256 token described below; an age tier supplied by the game client is never trusted.

## Deploy

Install dependencies with `pnpm install`, then set the deployment secrets and variables in the Cloudflare dashboard or with Wrangler. Set `AUTH_TOKEN_SECRET` as a Worker secret using `pnpm exec wrangler secret put AUTH_TOKEN_SECRET`. Configure `AUTH_ISSUER`, `AUTH_AUDIENCE`, and `ALLOWED_ORIGINS` as Worker variables. `ALLOWED_ORIGINS` is a comma-separated list of exact browser origins, for example `https://play.example.com,capacitor://localhost`. Configure Cloudflare Workers AI for the account and deploy with `pnpm exec wrangler deploy`.

The token issuer and Worker must share a high-entropy secret of their own. Never ship that secret in the client. For this Supabase project, set `AUTH_ISSUER` to `https://ctptaluforcucpqlvfdo.supabase.co/auth/v1` and `AUTH_AUDIENCE` to `authenticated` unless the project settings specify otherwise. Tokens must be JWT HS256 and include `sub` (stable Supabase account ID), `iss`, `aud`, and `exp` (Unix seconds); `iat` is optional. The modular verifier rejects bad signatures, future `iat` values, wrong issuer/audience, and missing or expired subjects. Client profile labels and arbitrary `age_tier` claims are ignored. Until a separate trusted age-verification service exists, authenticated accounts use the safest `youth` tier, with quick-chat/emote-only communication and no free-text chat.

## HTTP routes

`GET /health` returns a no-store JSON health response. `POST /rooms` requires `Authorization: Bearer <JWT>` and creates a safest-tier room. Successful requests return a six-character room code and `youth` tier. `GET /ws?roomCode=<code>` requires a WebSocket upgrade and an exact allowed `Origin`. A non-upgrade request receives `426 WEBSOCKET_UPGRADE_REQUIRED`.

## WebSocket protocol

On connection, the server sends a `hello` message requiring authentication. The client must send `{ "type": "auth", "token": "<JWT>" }` as its first message. The verified Supabase subject is used as the account identity; client profile labels are not used for authorization. On success the server sends `room.joined` and broadcasts `player.joined`.

Supported post-authentication messages are `player.pose` (`position`, `rotation`, strictly increasing integer `revision`), `player.outfit` (server allowlists values), `chat.quick` (`id` from the server allowlist), and `player.emote` (`id` from the server allowlist`). Free-text chat is not accepted in the unverified-age mode.

Rooms persist their tier and creation/expiry times in Durable Object storage and expire after 24 hours. Each room is limited to 12 authenticated players, four unauthenticated sockets, 4 KiB per message, and 30 messages per second per socket. The browser origin allowlist is not authentication; signed claims are still required.

## Validation

`pnpm worker:check` runs Wrangler's deploy dry-run and checks that the configured entry point and Durable Object bindings bundle. It does not deploy the Worker, provision Workers AI, configure secrets, test a real issuer, or prove policy quality of moderation. `GET /health` is a service availability endpoint, not a readiness check for credentials or AI.
