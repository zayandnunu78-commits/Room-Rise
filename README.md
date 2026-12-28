# Room Rise

Room Rise is an original, landscape-first social-play project. Its visual direction and activity layout are original; it is not a Rec Room modification.

## Current experience

After the device-progress boot sequence, players can use local profiles and enter **The Commons**, Room Rise's 3D social-hub prototype.

The Commons currently includes:
- A central fountain and open atrium as the main meeting landmark.
- A café and lounge seating for a relaxed hangout area.
- Four activity gates: Court, Creative Lab, Puzzle Garden, and Open Mic.
- A basketball practice corner with a ball that can be picked up and tossed.
- An upper overlook, welcome board, and avatar mirror station.
- A watch menu for the locker, activity doors, settings, and returning to the main menu.

## Account Authentication v1

The Capacitor/web client now uses Supabase Auth for email/password sign-in, sign-up, sign-out, persistent sessions, and automatic token refresh. Authentication is isolated from the existing device-local profiles and avatar storage. Set `VITE_SUPABASE_ANON_KEY` from the Supabase project settings before building; the project URL defaults to `https://ctptaluforcucpqlvfdo.supabase.co` and can be overridden with `VITE_SUPABASE_URL`. See `.env.example` for the non-secret client and Worker settings.

The Cloudflare Worker verifies the Supabase JWT signature, issuer, audience, expiration, issued-at time, and stable account subject. It never trusts local profile age labels or client-submitted age tiers. Until a separate trusted age-verification service exists, authenticated Worker rooms remain in the safest unverified mode with quick-chat and emotes only; free-text chat stays disabled. The existing Fly.io multiplayer endpoint and configuration remain unchanged and are not switched by this change.

The hub remains a local 3D walkthrough prototype and does not show networked players inside the plaza. **Play Online** connects to the Fly.io WebSocket service and automatically places each eligible player into an age-tier-matched public lobby (up to 16); quick chat and emotes are allowlisted, and free-text chat is not supported. Under-9 profiles remain offline. The service uses in-memory rooms, so a process restart clears lobbies. Local age-tier labels are not verified age, and this prototype is not a production service for minors.

## Controls

- **Keyboard:** WASD or arrow keys to move; drag the view with the mouse; E or Space to interact.
- **Touch devices:** use the on-screen joystick to move, drag the scene to look around, and tap TAP to interact.
- **Gamepad:** left stick to move, right stick to look, and the menu/watch controls shown in-game.

## Development

```bash
pnpm install
pnpm dev       # local development preview
pnpm typecheck # TypeScript validation
pnpm test      # unit, save compatibility, input, and localization tests
pnpm build     # production build and size report
pnpm smoke     # browser test after build
pnpm start     # separate Node WebSocket service
```

## Product boundaries

- Profiles and avatar choices are stored locally on the current device.
- Age-tier choices are editable labels, not age verification or an official rating.
- Public matchmaking is separate from the 3D Commons scene; the Commons itself remains local-only.
- The project does not claim voice chat, free-text chat, or networked player presence in the plaza.
- Preserve the existing `game3d.save` data format and the separate server, Cloudflare Worker, iOS, and Xbox scaffolding.
- A web build does not by itself produce a signed iOS IPA or Xbox MSIX.

## Key files

- `src/engine/boot-loader.ts`: device-dependent boot progress and renderer warmup.
- `src/engine/hub.ts`: The Commons 3D environment, movement, touch controls, and interactions.
- `src/ui/ui.ts`: menus, local profiles, hub panels, activity doors, and online-room UI.
- `src/engine/net.ts`: WebSocket public matchmaking client, quick chat, and emotes.
- `src/engine/avatar.ts`: avatar preview and custom model handling.
- `public/images/`: Room Rise icon, logo, and related artwork.
