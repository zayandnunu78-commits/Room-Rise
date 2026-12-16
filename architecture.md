# Room Rise architecture

## Active client — Step 1 boot loader

The TypeScript/Vite client currently renders only a boot sequence and a Step 2 placeholder. `src/main.ts` mounts the UI and starts `BootLoader`; `src/engine/boot-loader.ts` advances progress when device work finishes: document/font readiness, image decode and cached canvas tile, optional audio initialization/decode, then actual WebGL context and base shader compile/link. The visual bar interpolates between those task milestones. It has no elapsed-time progression. If WebGL fails, the client shows an incomplete/error status instead of claiming a successful 100% warmup.

`src/ui/ui.ts` contains the loader and “Boot Complete (100%) — Ready for Step 2 (Account & Main Menu)” state with Replay Boot only. The owner's supplied icon and logo live under `public/images/`; the tile is derived from the icon and a fallback SVG exists for the logo. The bar is implemented in CSS and tracks the accessible progress value. The optional local music URL is `public/audio/menu-theme.mp3`; no track is present, and missing/undecodable audio is skipped without blocking startup.

A PWA manifest requests landscape orientation. JavaScript orientation locking is best-effort because browsers can reject it outside supported contexts. The iOS plist and Xbox UWP host set native landscape preferences. The shell uses safe-area-aware spacing and landscape-first responsive sizing.

## Deferred product systems

Age selection, accounts, main menu, settings, avatar, multiplayer, lobbies, and new gameplay are intentionally not in this Step 1 client. The planned age tiers remain product design requirements, not live proof or authentication. Future age claims must come from a trusted issuer and be enforced server-side.

## Preserved platform/server scaffolding

`server/` remains a separate Node.js WebSocket prototype; the prior Worker/server files remain untouched where available. `ios/` retains its SwiftUI/WKWebView wrapper and IPA workflow. `xbox/` retains the UWP C#/WebView2 host, Xbox/Universal target declarations, package scripts, and GitHub workflow. This boot reset does not delete those projects or create sideloadable signed binaries.

## Validation limits

`pnpm typecheck`, `pnpm test`, `pnpm build`, and `pnpm smoke` validate the local web app and production browser behavior. They do not produce a signed iOS IPA or Xbox MSIX, validate physical-device orientation behavior, deploy the multiplayer service, configure age verification, or make accounts/cross-play live.
