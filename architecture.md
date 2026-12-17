# Room Rise architecture

## Active client — Step 2 menu and local profiles

`src/main.ts` owns the shared `SaveStore`, `ProfileStore`, `Audio`, `Input`, and `Ui` instances. `BootLoader` advances the Step 1 progress bar only when real device work finishes: document/font readiness, image decode and cached canvas tile, optional audio initialization/decode, then a WebGL context plus shader compile/link. At 100%, `Ui.complete()` fades the boot shell into the menu; there is no timer-based progress.

`src/ui/ui.ts` renders the boot shell and the menu shell, crossfades them, starts the optional menu-theme loop after a user gesture, and supports replaying the boot sequence. `src/ui/menu.ts` owns the three sliding cards (main, switch, create), the lobby and PIN dialogs, the saved-profile tiles, the form validation flow, and a geometry-based focus ring. `src/ui/focus.ts` contains the pure spatial picker used by keyboard/gamepad navigation.

`src/engine/accounts.ts` keeps up to eight local profiles in `roomrise.profiles.v1`. Usernames are 3–16 characters, start with a letter, and allow letters, digits, and underscores. A small leetspeak-aware profanity list rejects obvious names; duplicate names are compared case-insensitively. Optional 4-digit PINs are stored as salted SHA-256 digests when Web Crypto is available (with a non-cryptographic fallback only when it is not). This is a local convenience lock, not authentication. The active profile id, username, tier, and timestamps are the only profile fields; no birth date or personal information is collected. The existing `game3d.save` schema is untouched.

`src/engine/avatar.ts` builds the mascot from primitives with Three.js: a rounded body, stylized head, rainbow curved visor, blinking eyes, smile, floating hands, legs/shoes, a rainbow shirt patch, a tier-colored pin, and a soft ground shadow. There is no physics or external model. A single render loop handles breathing, blinking, pointer/stick head look, and a short cheer on profile save/tier preview. Pixel ratio is capped, rendering pauses when hidden or inactive, resize work is throttled, and `prefers-reduced-motion` dampens the animation. If WebGL is unavailable, the stage falls back to a static CSS mascot instead of failing the menu.

`src/engine/input.ts` polls keyboard, Xbox gamepad, and touch. The gamepad maps D-pad/left stick to normalized movement and A/B to edge-triggered confirm/back. Text fields keep their normal arrows, Space, Enter, and Escape behavior. The menu consumes movement with a hold-repeat timer, selects the next control by screen geometry, and scrolls only the active card/list. Touch taps use the same delegated click actions. `src/engine/audio.ts` synthesizes UI clicks/whooshes and loops `public/audio/menu-theme.mp3` only when it loads; the top-left control persists mute state.

The PWA manifest requests landscape orientation. JavaScript orientation locking is best-effort because browsers can reject it outside supported contexts. The iOS plist and Xbox UWP host set native landscape preferences. CSS uses `env(safe-area-inset-*)` for notches and home bars, a two-column 16:9 layout, and a stacked portrait fallback.

## Deferred product systems

Lobbies, matchmaking, multiplayer, cross-play, chat/emotes, gameplay, settings, and server-side age verification are not in this client. The three age brackets are local product preferences, not official ratings or proof of age. Future age claims must come from a trusted issuer and be enforced server-side. The PLAY action intentionally stops at the Step 3 placeholder.

## Preserved platform/server scaffolding

`server/` remains a separate Node.js WebSocket prototype. The Cloudflare Worker scaffold, iOS SwiftUI/WKWebView host, and Xbox UWP/WebView2 host and packaging workflow remain in place. This step does not delete those projects or create signed IPA/MSIX artifacts.

## Validation limits

`pnpm typecheck`, `pnpm test`, `pnpm build`, and `pnpm smoke` validate the local web app and production browser behavior, including the boot fade, Three.js avatar initialization, account/PIN flows, gamepad and touch navigation, and responsive layouts. They do not produce a signed iOS IPA or Xbox MSIX, validate physical-device notch/orientation behavior, deploy the multiplayer service, configure age verification, or make accounts/cross-play live.
