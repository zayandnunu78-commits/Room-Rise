# RoomRise for iOS

This iOS host packages the offline Room Rise web client inside a native SwiftUI app using `WKWebView`. It includes the Step 1 device boot and the Step 2 landscape main menu with a live Three.js mascot and local-only profiles. It does not add online accounts, chat, network services, or a backend. The native target is restricted to landscape. The wrapper is an initial device target and has not yet been compiled or tested on an Apple device.

## Requirements

Use a Mac with Xcode 15 or newer, command-line tools, Node.js 20+, pnpm 10.18.0, and [XcodeGen](https://github.com/yonaskolb/XcodeGen). XcodeGen is used because the project definition is kept in `project.yml` rather than checking in generated Xcode project files.

```bash
brew install xcodegen
corepack enable
corepack prepare pnpm@10.18.0 --activate
```

## Prepare and run

From the repository root:

```bash
bash ios/prepare-ios.sh
cd ios
xcodegen generate
open RoomRise.xcodeproj
```

In Xcode, choose the `RoomRise` scheme and an iPhone/iPad simulator or connected device, select your development Team under **Signing & Capabilities**, then Run. The prepare script runs the project's normal frozen install, asset restoration, TypeScript checks, production build and bundle-size check, then copies `dist/` into `ios/Resources/Web/`. That generated directory is ignored by Git and is recreated by the script.

For a simulator build from the repository root:

```bash
xcodebuild -project ios/RoomRise.xcodeproj \
  -scheme RoomRise \
  -destination 'generic/platform=iOS Simulator' \
  CODE_SIGNING_ALLOWED=NO build
```

## Export an installable IPA

A signed IPA requires a valid Apple development or distribution certificate and matching provisioning profile/team. In Xcode, select a real iOS device as the destination, set the signing Team, then choose **Product → Archive**. In Organizer, select the archive and use **Distribute App** to export a development or Ad Hoc IPA suitable for the intended devices. App Store distribution uses its own signing and App Store Connect workflow.

This Linux sandbox can prepare and validate the web bundle and source files, but it cannot run Xcode, sign an iOS app, or produce an IPA. No signing credentials are included in the repository. Test WebGL avatar rendering, safe-area spacing around the notch and home bar, touch and gamepad menu input, audio activation, local profile/PIN persistence, and background/foreground behavior on an actual iPhone before treating the wrapper as ready for distribution.
