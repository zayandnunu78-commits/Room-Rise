# Room Rise requirements

## Step 1 — Clean reset and real-progress boot screen

- Render only the boot/loading screen and the completion placeholder. Defer account selection, age gate, main menu, settings, avatar, lobby, and gameplay until the owner directs Step 2.
- Use the owner's rainbow visor file at `public/images/room-rise-icon.png` as the tiled, diagonally scrolling wallpaper and launcher icon artwork. Use the supplied ROOM RISE wordmark at `public/images/room-rise-logo.png` as the boot centerpiece, with an SVG fallback.
- Build the progress bar as interface code, not as an image. Display the exact live percentage and current stage; interpolate only the visual fill, not a timer.
- Progress stages must reflect completed local tasks: DOM hydration/fonts (0–25%), logo and icon preload plus cached tiled pattern (25–55%), Web Audio initialization and optional menu-theme buffer (55–80%), and WebGL context plus real base shader compilation/link (80–100%). If `public/audio/menu-theme.mp3` has not been added, skip the track load and reach the audio milestone honestly. Never claim a shader warmup completed if it failed.
- When initialization succeeds, transition to “Boot Complete (100%) — Ready for Step 2 (Account & Main Menu)” and provide a Replay Boot control. Replay must rerun the same task sequence from 0%.
- Present a landscape-first/fullscreen layout with safe-area padding. Request landscape orientation in supported PWA/mobile contexts; restrict native iOS declarations and the Xbox host to landscape. A browser may deny JavaScript orientation-lock requests unless the user installed/launched fullscreen.
- Do not ship gameplay, create fake progress with a hardcoded timer, or fake account, age verification, online, or audio capabilities.

## Preserved product and infrastructure requirements

- Room Rise is an original cross-platform social-play-inspired project, not a Rec Room modification. Future age tiers remain planned product experiences: Under 9 Junior/offline-safe, 9–12 Youth, and 13+ Standard. They are not official ratings; they are deferred from this boot-only step.
- Under-9 is offline/solo-safe with no open online chat. Youth rooms must be isolated from Standard and use approved quick-chat and emotes only, with no free-text chat. Standard rooms must be isolated from Youth and may use moderated text, quick-chat, and emotes. Server-side age claims require a trusted issuer; never treat a client-selected value as proof.
- Do not collect birth date or other personal information in the boot shell. Do not add fake remote players or present planned online services as active.
- Preserve the `game3d.save` local-storage format and existing local data. This reset must not clear browser storage.
- Preserve the Node server, Worker/server scaffold, iOS host/build workflow, Xbox UWP/packaging project, and their existing workflows. Do not use GDK/Partner Center.
- A Rec Room playtrack has not been included. The code may skip an absent `public/audio/menu-theme.mp3`; do not substitute or claim playback.
