# RoomRise architecture

## Game

The existing TypeScript/Vite/Three.js/Rapier game remains the gameplay source of truth. `Player` retains the Rapier character controller; the camera enters first-person during play. `VrInteractions` adds spring-damped kinematic hand bodies, dynamic throwables, and scene-based pressable turn-mode buttons. The existing unified `Input` maps Xbox standard gamepad controls and keyboard actions; the existing `TouchControls` forwards grab, throw, and turn-toggle actions to the same state.

## Startup and entry

`main.ts` starts the CSS-animated splash before loading Three.js/Rapier and the local game. The progress label advances only when real local initialization stages complete. A minimum-duration timer (or a permitted tap/A skip) cross-fades to an offline age-content notice, whose single continue action opens the existing title/lobby. The notice collects no age or account data. The supplied emblem is copied unchanged into `public/`; a small derived alpha mask is used only for its one-pass shimmer. The synthesized reveal chime uses the existing SFX bus, is silent when muted, and waits for browser audio unlock when autoplay is blocked.

## Xbox host

`xbox/RoomRise.Uwp` is a UWP C# host using WinUI 2's WebView2 control. The Windows build first compiles the web application, copies `dist/` into the host's packaged `Assets/Web/` tree, then builds an x64 UWP app targeting Windows.Xbox and Windows.Universal. A virtual host mapping (`https://roomrise.local`) gives the fully local/offline game a normal same-origin URL, preserving absolute web asset paths. The GitHub Actions workflow signs a development MSIX with an ephemeral self-signed certificate and publishes the package plus certificate as workflow artifacts for Device Portal sideload testing.

## Limits

The sandbox can validate TypeScript and web assets but cannot run Visual Studio/MSBuild, sign with a trusted owner certificate, or verify installation on an Xbox. Xbox sideload success, UWP framework dependencies, Gamepad API behavior, and WebView2 performance require a Windows build and console test. This is a development sideload package, not a Store-ready Xbox release.

## iOS host

`ios/` defines a native SwiftUI shell with a `WKWebView` that loads the Vite output from the app bundle. `ios/prepare-ios.sh` uses the existing frozen pnpm build, then copies `dist/` into the XcodeGen resource tree. The relative Vite base makes the game's scripts, fonts, and other assets portable inside the bundle. Navigation is restricted to local file URLs; the web game uses its existing touch controls and browser-local save. XcodeGen generates the Xcode project from `ios/project.yml`; compiling and signing an installable IPA requires macOS/Xcode and the owner's Apple signing identity.
