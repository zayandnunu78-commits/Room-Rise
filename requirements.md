# RoomRise requirements

- RoomRise is an original offline/local social-play-inspired prototype, not a Rec Room modification.
- The first edition is for ages 8 and under, with intended activity styles rated 4+ and 7+.
- No voice chat, text chat, user accounts, public user-generated content, personal-data collection, server, database, or simulated remote players.
- The web prototype should work locally/offline and save only browser-local progress.
- Startup presents the supplied Room Rise emblem and the exact `CROSS-PLAY REVIVAL • XBOX • iOS • ANDROID` brand badge, then an offline age-content notice, then the existing title/lobby. The badge is branding only; the prototype must not imply that online cross-play is live.
- The age-content notice describes the 8-and-under audience and 4+/7+ internal content targets; it is not official age verification or an official rating. Do not ask for a birth date or other personal information, and do not add login/accounts.
- The splash lasts about 3.5 seconds, with logo reveal/title/shimmer, truthful progress for actual local engine, physics, world, and input setup, and tap or Xbox A skip available after 1.5 seconds. A gentle synthesized chime must respect the existing mute/SFX bus and browser audio-unlock rules.
- Startup layout supports landscape mobile safe areas and Xbox/TV overscan margins. Keep effects lightweight (CSS/compositor animations and a small raster emblem/mask; no new runtime dependency or network-loading step).
- Xbox access targets a browser/WebView host with standard gamepad support; it is not a native Xbox Store release.
- Active interaction goals: physics-aware first-person movement; smooth spring-follow controller hands; Rapier-grabbable and throwable objects; physical 3D press buttons; smooth and 45-degree snap-turning modes; controller and mobile touch input.
- The Xbox sideload target requested by the owner is a signed UWP MSIX/APPX host using WinUI 2 WebView2, packaged for Windows.Xbox and Windows.Universal, with a GitHub Actions build. No GDK Partner Center workflow is requested.
- A signed package produced by a CI self-signed certificate is for development/testing only; it is not a Store signing identity. Validate installation and WebView2 runtime behavior on the owner's Xbox Developer Mode console.
- The iOS version uses a SwiftUI/WKWebView shell around the same Three.js/Rapier game, with the compiled web assets bundled locally for offline play and existing touch controls.
- An installable/signed iOS IPA must be archived and exported with Xcode on macOS using the owner's Apple development or distribution signing identity; this Linux environment can prepare source and web assets but cannot sign an IPA.
