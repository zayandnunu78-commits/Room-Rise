# Room Rise requirements

## Step 1 — Real-progress boot screen (preserved)

- Keep the landscape-first, fullscreen boot sequence for iOS, Android, and Xbox. Use the supplied `public/images/room-rise-icon.png` as the tiled, diagonally scrolling rainbow-visor wallpaper and `public/images/room-rise-logo.png` as the supplied ROOM RISE wordmark, with the SVG fallback.
- The progress bar is interface code and reports device work—not elapsed time: DOM/fonts (0–25%), artwork and cached tile (25–55%), Web Audio plus optional local menu track (55–80%), then a real WebGL context and compiled/linked base shaders (80–100%). Never claim an absent track is playing or a failed renderer warmed up.
- At successful 100%, fade directly into Step 2. Do not stop at the former completion placeholder. Preserve safe-area spacing, best-effort browser orientation lock, and native landscape declarations.

## Step 2 — Landscape menu and local profiles

- Preserve the same pitch-black `#050508` background, faint diagonal rainbow-visor wallpaper, supplied logo, and © 2026 Room Rise mark. Use a responsive landscape split layout: lightweight code-built Three.js avatar on the left; a rounded dark-frosted account/play card on the right.
- Animate the avatar with gentle breathing, occasional blinking/happy expression, lightly floating hands, and a rainbow visor emblem on its shirt. It is a visual preview only, not gameplay or networked presence. Keep rendering lightweight and pause it when the menu is hidden or the document is suspended.
- The main card shows the current local `@Username`, the selected age-tier pill, PLAY, and SWITCH ACCOUNT. PLAY opens “Lobby Ready — Step 3 Coming Soon” with an explicit note that no lobby or online service is connected.
- SWITCH ACCOUNT slides to saved local profile tiles with back and add-account controls. Create Account provides a `@Username` field, random-name helper, basic profanity filter, optional four-digit local PIN, and the three age-tier choices with their planned descriptions. SAVE & PLAY stores and activates the profile; changing profiles updates the avatar preview.
- Store profiles under a separate versioned localStorage key. Never change, clear, or repurpose the legacy `game3d.save` record. Store a salted PIN verifier rather than the PIN itself; a PIN is local convenience only, not secure authentication.
- Support touch and Xbox D-pad/left-stick focus movement, A to select, B to go back, visible focus styling, safe-area padding, and concise click/whoosh feedback. Provide a top-left mute/unmute control and loop `public/audio/menu-theme.mp3` only if that local file exists. The file is currently absent, so do not claim music playback.

## Product and service truthfulness

- Room Rise is an original social-play-inspired project, not a Rec Room modification. All Step 2 profiles and age selections are local and editable. Under-9 Junior Safe Mode, 9–12 Youth Cross-Play + Quick-Chat/Emotes, and 13+ Standard Cross-Play are displayed as planned product tiers; the selected tier is not age proof or an official rating.
- This step has no live login, age verification, matchmaking, server connection, cross-play, voice/text chat, quick-chat, or online lobby. Do not invent other players or imply any of these services are active. The account UI must clearly label profiles as local/offline.
- Preserve the Node server, Cloudflare Worker/server scaffold, iOS host/build workflow, Xbox UWP/packaging project, and their existing workflows. Do not use GDK/Partner Center. Do not claim an iOS IPA or Xbox package was produced unless a corresponding workflow actually produces and verifies it.
