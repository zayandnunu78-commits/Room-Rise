# Room Rise

## Current step: boot loader only

Step 1 is a clean, boot-only reset. Startup displays the owner's rainbow visor wallpaper, the Room Rise wordmark, a code-built rainbow progress bar, real device-task status, and a **Boot Complete (100%) — Ready for Step 2 (Account & Main Menu)** placeholder with Replay Boot. Account selection, age-tier screens, settings, the main menu and gameplay are deferred until the owner gives the Step 2 direction.

Progress comes from completed work on the device—not a timer: DOM mount and `document.fonts.ready`; logo/icon preload and a canvas-cached visor tile; Web Audio initialization and optional menu-theme decode; and creation of a WebGL context followed by shader compile/link. If `public/audio/menu-theme.mp3` is absent or cannot decode, the loader gracefully completes the audio milestone without claiming that music played. An actual WebGL initialization error remains visible as an incomplete boot rather than falsely showing 100%.

The supplied image assets are `public/images/room-rise-icon.png` and `public/images/room-rise-logo.png`. The icon is also used for generated PWA, Apple touch, and Xbox launcher art; the wordmark has an SVG fallback. The logo asset is ready for the Step 2 account/menu card. No menu track has been added.

```bash
pnpm install
pnpm dev       # local development preview
pnpm typecheck # TypeScript validation
pnpm test      # unit, save compatibility, input, and localization tests
pnpm build     # production build and size report
pnpm smoke     # browser test after build: real boot, WebGL, layout, replay
pnpm start     # separate Node WebSocket prototype in server/
```

## Boundaries and retained projects

The existing `game3d.save` local-storage schema is unchanged. Step 1 does not read or erase existing saved preferences/records. Server code is separate and is not evidence that account login, age verification, online lobbies, or cross-play work in the client.

`server/` and the Cloudflare Worker scaffold remain separate. `ios/` keeps its SwiftUI/WKWebView host and build workflow, with supported device orientations restricted to landscape. The PWA manifest requests landscape orientation where supported; mobile browsers may restrict orientation locking to an installed/fullscreen context. `xbox/` retains the UWP/WebView2 host, MSIX packaging workflow, and Xbox target declarations, with landscape rotation preference and updated Room Rise launcher artwork. This web build does not produce a signed IPA or MSIX.

## Project files

- `src/engine/boot-loader.ts`: device-dependent progress tasks and shader warmup.
- `src/ui/ui.ts`: boot display and replayable completion placeholder only.
- `src/main.ts`: startup orchestration and gamepad confirmation for Replay Boot.
- `src/engine/audio.ts`: existing local Web Audio helper; no theme is bundled.
- `public/images/`: supplied Room Rise icon, logo, generated launcher sizes, and fallback.


## Dorm Room foundation (engine modules)

The following reusable modules are now present on `step-3-social-hub`:

- `src/engine/dorm-save.ts`: versioned local dorm preferences, up to three layouts, and bounded prop data. Solo is the default privacy mode. The chat tier is a data preference only; production chat access and age-appropriate restrictions must be enforced by trusted server-side systems.
- `src/engine/teleport-audio.ts`: original procedural aim and arrival sounds. Call `unlock()` directly from a user gesture before playback on iOS Safari/WebView.
- `src/engine/teleport-beam.ts`: reusable Three.js teleport arc and landing marker. The caller must provide a validated landing point from the real collision/floor system.

These are foundation modules, not a finished Dorm Room scene. They are not yet wired into the boot UI, player movement, multiplayer, or avatar renderer, and device/build validation remains to be run.


### Dorm foundation wiring

The existing `SocialHub` now receives the `DormSaveStore` created at app startup and renders the saved props from the first local layout. Saved prop positions, rotations, and validated colors are applied to lightweight Three.js meshes. The existing menu, profile flow, and network room client remain in place.

Teleport controls are connected inside the dorm: hold/drag on the right side to aim the beam at a valid floor point, then release to teleport. The aim hum and arrival cue use the procedural `TeleportAudio` module. The beam only accepts floor intersections inside the room bounds; this is a starter teleport interaction, not a full collision or navigation system.

The builder UI for creating/editing props and selecting layouts is still a separate next step. These changes have not yet been validated by a local typecheck/build or on-device run.
