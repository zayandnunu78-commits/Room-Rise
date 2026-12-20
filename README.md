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

The hub is a local 3D walkthrough prototype. It does not currently show networked players inside the plaza. The separate online-room flow supports room creation/joining, real connected-player lists, allowlisted quick chat, and emotes when its WebSocket service is reachable. Do not treat the local hub as proof of live plaza matchmaking.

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
- The online-room service is separate from the 3D Commons scene.
- The project does not claim voice chat, free-text chat, or networked player presence in the plaza.
- Preserve the existing `game3d.save` data format and the separate server, Cloudflare Worker, iOS, and Xbox scaffolding.
- A web build does not by itself produce a signed iOS IPA or Xbox MSIX.

## Key files

- `src/engine/boot-loader.ts`: device-dependent boot progress and renderer warmup.
- `src/engine/hub.ts`: The Commons 3D environment, movement, touch controls, and interactions.
- `src/ui/ui.ts`: menus, local profiles, hub panels, activity doors, and online-room UI.
- `src/engine/net.ts`: WebSocket room client, quick chat, and emotes.
- `src/engine/avatar.ts`: avatar preview and custom model handling.
- `public/images/`: Room Rise icon, logo, and related artwork.
