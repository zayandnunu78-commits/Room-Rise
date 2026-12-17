# Room Rise

## Current step: Step 2 landscape main menu and local accounts

Startup still runs the Step 1 device boot sequence: the supplied rainbow visor wallpaper, the Room Rise wordmark, and a code-built progress bar driven by completed work (DOM/fonts, artwork and cached tile, optional audio decode, and a real WebGL shader compile). At exactly 100% the boot shell fades into the Step 2 menu.

The menu is a landscape split screen. The left half renders a live, lightweight Three.js mascot with idle breathing, blinking and happy expressions, floating hands, and a rainbow visor patch on its shirt. The right half is a dark-frosted account card (`rgba(18, 18, 26, 0.92)` with a rainbow-glow border) showing the supplied logo, the active `@Username`, an age-bracket pill, a primary PLAY button, and SWITCH ACCOUNT. PLAY opens the **Lobby Ready — Step 3 Coming Soon** modal.

SWITCH ACCOUNT slides the main card out and slides in saved local profiles with a back arrow and a `+` button. `+` opens Create Account: username entry with a random-name generator and a basic profanity filter, an optional 4-digit PIN, the three age brackets (Under-9 Junior Safe Mode, 9–12 Youth Cross-Play + Quick-Chat/Emotes, 13+ Standard Cross-Play), and SAVE & PLAY. Profiles are stored in `localStorage` under `roomrise.profiles.v1`; the existing `game3d.save` record is left intact.

Both touch and controller input are supported. The layout uses iPhone safe-area insets, and the gamepad adapter maps D-pad/left stick to spatial focus movement, A to select, and B to go back. Focus rings and synthesized click/whoosh sounds make the menu feel responsive.

`public/audio/menu-theme.mp3` is still not bundled. The client attempts to loop it when present; if it is absent or cannot decode, startup and the menu continue normally and no playback is claimed. The top-left Mute/Unmute control updates the existing saved audio preference.

```bash
pnpm install
pnpm dev       # local development preview
pnpm typecheck # TypeScript validation
pnpm test      # unit tests for save, accounts, input, focus, UI, and localization
pnpm build     # production build and size report
pnpm smoke     # browser test after build: boot fade, menu, avatar, accounts, PIN, gamepad, touch, layouts
pnpm start     # separate Node WebSocket prototype in server/
```

## Boundaries

Profiles and age brackets are local device preferences, not identity or age verification. A local PIN is a convenience lock, not authentication, and can be bypassed by anyone with access to browser storage. Accounts, age verification, online lobbies, cross-play, chat, and gameplay are not live. The PLAY modal only says Step 3 is coming.

`server/` and the Cloudflare Worker scaffold remain separate. `ios/` keeps its SwiftUI/WKWebView host and build workflow, with supported device orientations restricted to landscape. The PWA manifest requests landscape orientation where supported; mobile browsers may restrict orientation locking to an installed/fullscreen context. `xbox/` retains the UWP/WebView2 host, MSIX packaging workflow, and Xbox target declarations, with landscape rotation preference and updated Room Rise launcher artwork. This web build does not produce a signed IPA or MSIX.

## Project files

- `src/engine/boot-loader.ts`: device-dependent boot progress and shader warmup.
- `src/engine/accounts.ts`: local profiles, age tiers, username validation/profanity filter, random names, and salted PIN digests.
- `src/engine/avatar.ts`: the procedural Three.js mascot and idle/blink/cheer animation.
- `src/engine/audio.ts`: Web Audio mixer, optional looping menu theme, and synthesized UI sounds.
- `src/ui/ui.ts`: boot shell, menu transition, music unlock, and replay.
- `src/ui/menu.ts`: account cards, switch/create panels, modal, focus ring, and touch/gamepad interaction.
- `src/ui/focus.ts`: pure spatial focus selection.
- `public/images/`: supplied Room Rise icon, logo, generated launcher sizes, and fallback.
