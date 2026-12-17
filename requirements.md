# Room Rise requirements

## Step 1 — Clean reset and real-progress boot screen

- Render only the boot/loading screen until initialization completes. Defer account selection, main menu, settings, avatar, lobby, and gameplay until the owner directs the next step.
- Use the owner's rainbow visor file at `public/images/room-rise-icon.png` as the tiled, diagonally scrolling wallpaper and launcher icon artwork. Use the supplied ROOM RISE wordmark at `public/images/room-rise-logo.png` as the boot centerpiece, with an SVG fallback.
- Build the progress bar as interface code, not as an image. Display the exact live percentage and current stage; interpolate only the visual fill, not a timer.
- Progress stages must reflect completed local tasks: DOM hydration/fonts (0–25%), logo and icon preload plus cached tiled pattern (25–55%), Web Audio initialization and optional menu-theme buffer (55–80%), and WebGL context plus real base shader compilation/link (80–100%). If `public/audio/menu-theme.mp3` has not been added, skip the track load and reach the audio milestone honestly. Never claim a shader warmup completed if it failed.
- When initialization succeeds, provide a Replay Boot control. Replay must rerun the same task sequence from 0%.
- Present a landscape-first/fullscreen layout with safe-area padding. Request landscape orientation in supported PWA/mobile contexts; restrict native iOS declarations and the Xbox host to landscape. A browser may deny JavaScript orientation-lock requests unless the user installed/launched fullscreen.
- Do not ship gameplay, create fake progress with a hardcoded timer, or fake account, age verification, online, or audio capabilities.

## Step 2 — Landscape main menu and local account screen

- Fade smoothly from the 100% boot bar into a split-screen landscape menu. Keep the pitch-black (`#050508`) diagonally scrolling rainbow-visor wallpaper and the optional `public/audio/menu-theme.mp3` loop, with a top-left Mute/Unmute control.
- Left half: a smooth, lightweight Three.js mascot (no heavy physics) standing on the left, with idle breathing, blinking/happy expressions, floating hands, and a rainbow visor emblem on the shirt.
- Right half: a rounded dark-frosted card using `rgba(18, 18, 26, 0.92)` and a subtle rainbow glow border. It shows the supplied rainbow ROOM RISE logo, the active `@Username`, an age-tier pill (Under-9, 9–12, or 13+), a large vibrant PLAY button that opens a **Lobby Ready — Step 3 Coming Soon** modal, and a secondary SWITCH ACCOUNT button directly underneath.
- SWITCH ACCOUNT slides the right-hand card out and slides in a Switch Account card with a back arrow, a `+` Add Account button in the header, and clickable saved-profile tiles from localStorage.
- `+` slides in a Create Account form with: a `@Username` input and random-name generator (for example `@SizzlingMouse`) with basic profanity filtering; an optional local 4-digit PIN/password toggle; an age-bracket selector labelled Under-9 (Junior Safe Mode), 9–12 (Youth Cross-Play + Quick-Chat/Emotes), and 13+ (Standard Cross-Play); and SAVE & PLAY, which saves the profile locally, updates the 3D avatar preview, and returns to the main PLAY card.
- Support touch taps with iPhone notch/home-bar safe areas, and Xbox controller navigation (D-pad/left stick focus highlight, A to select, B to go back) with crisp UI whoosh/click sounds.
- Keep the 3D avatar and menu performant on mobile: no physics, capped pixel ratio, pause when hidden, and reduced motion support.

## Preserved product and infrastructure requirements

- Room Rise is an original cross-platform social-play-inspired project, not a Rec Room modification. The three age tiers remain planned product experiences: Under 9 Junior/offline-safe, 9–12 Youth, and 13+ Standard. They are not official ratings. Under-9 is offline/solo-safe with no open online chat. Youth rooms must be isolated from Standard and use approved quick-chat and emotes only, with no free-text chat. Standard rooms must be isolated from Youth and may use moderated text, quick-chat, and emotes. Server-side age claims require a trusted issuer; never treat a client-selected value as proof.
- Do not collect birth date or other personal information. Profiles are local display names and a locally selected age bracket only. Do not add fake remote players or present planned online services as active.
- A local PIN is a convenience lock, not authentication, and must not be described as secure account protection.
- Preserve the `game3d.save` local-storage format and existing local data. Profile saves must not clear browser storage or the existing save record.
- Preserve the Node server, Worker/server scaffold, iOS host/build workflow, Xbox UWP/packaging project, and their existing workflows. Do not use GDK/Partner Center.
- A Rec Room playtrack has not been included. The code may skip an absent `public/audio/menu-theme.mp3`; do not substitute or claim playback. The mute control may still persist the preference.
