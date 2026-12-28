# Room Rise

Room Rise is an original, landscape-first social-play project. Its visual direction and activity layout are original; it is not a Rec Room modification.

## Current experience

After the device-progress boot sequence, players can use local profiles, optionally sign in through a parent/guardian account for cloud profile sync, and enter **The Commons**, Room Rise's 3D social-hub prototype.

The Commons currently includes:
- A central fountain and open atrium as the main meeting landmark.
- A café and lounge seating for a relaxed hangout area.
- Four activity gates: Court, Creative Lab, Puzzle Garden, and Open Mic.
- A basketball practice corner with a ball that can be picked up and tossed.
- An upper overlook, welcome board, and avatar mirror station.
- A watch menu for the locker, activity doors, settings, and returning to the main menu.

The hub remains a local 3D walkthrough prototype and does not show networked players inside the plaza. **Play Online** connects to the Fly.io WebSocket service and automatically places each eligible player into an age-tier-matched public lobby (up to 16); quick chat and emotes are allowlisted, and free-text chat is not supported. Under-9 profiles remain offline. The service uses in-memory rooms, so a process restart clears lobbies. Local age-tier labels are not verified age, and this prototype is not a production service for minors.

## Parent account setup

1. Apply `supabase/migrations/202612280001_parent_accounts.sql` in the Supabase SQL editor.
2. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in the web build environment. See `.env.example`; never put a service-role key or JWT signing secret in browser variables.
3. Enable email confirmation in Supabase Auth and add the exact deployed app origin to the allowed redirect URLs.
4. In Room Rise, open **Parent / Guardian Account**, create the account using a parent/guardian email, confirm the email, then sign in to sync player profiles.

The account layer is a technical foundation, not a claim of COPPA compliance or verifiable parental consent. Review the privacy notice, parental-consent method, retention/deletion process, and applicable requirements before public release. A parent/guardian should create and manage the account; child profiles do not collect separate email addresses.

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

- Player profiles and versioned save settings can be synced to a parent/guardian-owned Supabase account; local profiles remain available offline.
- Custom avatar model files and local profile PIN verifiers remain on the current device in this version.
- Age-tier choices are editable labels, not age verification or an official rating. They must not be treated as verified identity or as a parental-consent record.
- Public matchmaking is separate from the 3D Commons scene; the Commons itself remains local-only.
- The project does not claim voice chat, free-text chat, or networked player presence in the plaza.
- Parent accounts use Supabase Auth; cloud player rows are protected by owner-scoped row-level security. Account sync requires the migration and browser-safe Supabase environment values described below.
- Account sign-in does not yet authenticate the separate realtime matchmaking service. Do not treat online matchmaking as account-secured until the server token flow is integrated and tested.
- Preserve the existing `game3d.save` data format and the separate server, Cloudflare Worker, iOS, and Xbox scaffolding.
- A web build does not by itself produce a signed iOS IPA or Xbox MSIX.

## Key files

- `src/engine/boot-loader.ts`: device-dependent boot progress and renderer warmup.
- `src/engine/hub.ts`: The Commons 3D environment, movement, touch controls, and interactions.
- `src/ui/ui.ts`: menus, local profiles, hub panels, activity doors, and online-room UI.
- `src/engine/net.ts`: WebSocket public matchmaking client, quick chat, and emotes.
- `src/engine/avatar.ts`: avatar preview and custom model handling.
- `public/images/`: Room Rise icon, logo, and related artwork.
