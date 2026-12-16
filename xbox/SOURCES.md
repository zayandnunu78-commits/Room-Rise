# Platform source notes

The Xbox host choice was checked against Microsoft documentation on 2026-12-13:

- **WinUI 2 / UWP WebView2**: Microsoft's current guide says the WinUI 2 UWP WebView2 article applies to Windows and Xbox and shows installing Microsoft.UI.Xaml 2.8+, which brings Microsoft.Web.WebView2 as a dependency. https://learn.microsoft.com/en-us/microsoft-edge/webview2/get-started/winui2
- **WebView2 on Xbox**: Microsoft documents remote debugging a WebView2 WinUI 2 (UWP) app deployed to Xbox Developer Mode, confirming that this host path exists. https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/remote-debugging-xbox
- **Device family manifest**: The TargetDeviceFamily reference names `Windows.Xbox`, says its minimum must be at least 10.0.14393.0, and provides the `Windows.Universal` pattern. RoomRise uses a higher 10.0.19041.0 minimum for both. https://learn.microsoft.com/en-us/uwp/schemas/appxpackage/uapmanifestschema/element-f-targetdevicefamily
- **Xbox Device Portal sideloading**: Microsoft's Xbox development options describe manually sideloading a signed app package and dependencies through Xbox Device Portal. https://learn.microsoft.com/en-us/windows/uwp/apps-for-xbox/development-options

These references establish the documented platform path, not a successful build or installation on a specific Xbox. The UWP/MSIX workflow still requires validation on Windows with the matching SDK and on the target console.
