# Room Rise architecture

## Active client — boot to local account menu

The TypeScript/Vite client retains the device-driven landscape boot sequence. `src/main.ts` mounts `Ui`, `ProfileStore`, shared `Audio`, `Input`, and `BootLoader`. Boot progress reflects fonts, supplied brand artwork and cached tile, Web Audio plus the optional local music file, and a real WebGL context with shader compile/link. At 100%, `Ui.complete()` fades directly into the Step 2 menu; it no longer stops at a completion placeholder. The original artwork, black/rainbow wallpaper, safe-area rules, native landscape declarations, and server/iOS/Xbox scaffolding remain intact.

`src/ui/ui.ts` owns the account/play card, switcher, create form, optional PIN prompt, and Step 3 placeholder modal. `src/engine/profiles.ts` stores profiles in `roomrise.local-profiles.v1`, separate from the unchanged `game3d.save` record. Handles are normalized and checked against a small local profanity list. An optional PIN is salted and PBKDF2-hashed in the browser; it is a convenience gate, not account security. Age tiers are editable local labels and are not age verification.

`src/engine/avatar.ts` creates a lightweight Three.js character from simple geometry and a generated visor texture. It animates breathing, blinking, and floating hands and changes shirt accent color for the active profile. The renderer uses a capped pixel ratio, observes its host size, pauses while the document is hidden, and disposes its geometry/materials on teardown. It is a local visual preview, not a networked player or gameplay character.

`src/engine/input.ts` maps keyboard arrows and the Xbox D-pad/left stick to focus movement, A to select, and B to back; normal DOM buttons retain touch support. UI click and whoosh cues are synthesized through the existing Web Audio mixer. `public/audio/menu-theme.mp3` is optional and currently absent; the menu does not claim to play music unless boot actually decoded it. English and Simplified Chinese UI keys are kept in parity.

## Product boundaries and preserved infrastructure

All profiles and selected tiers are stored only on the current device. Under-9 Junior Safe Mode, 9–12 Youth Cross-Play + Quick-Chat/Emotes, and 13+ Standard Cross-Play are descriptions of intended tiers, not proof or official ratings. The Step 3 modal explicitly states that no lobby, online play, chat, matchmaking, or cross-play is connected. The app does not create fake remote users.

`server/`, `worker/`, `ios/`, and `xbox/` remain separate preserved scaffolding. No GDK/Partner Center workflow is used. A web build or local profile does not produce a signed IPA/MSIX or deploy a multiplayer service.

## Validation

`pnpm typecheck`, `pnpm test`, `pnpm build`, and `pnpm smoke` validate the browser client and production interactions. They do not verify physical-device orientation, secure account authentication, age verification, online services, or native package production.
