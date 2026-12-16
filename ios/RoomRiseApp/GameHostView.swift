import SwiftUI
import UIKit
import WebKit

struct GameHostView: UIViewRepresentable {
    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.allowsInlineMediaPlayback = true

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.scrollView.isScrollEnabled = false
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.isOpaque = false
        webView.backgroundColor = UIColor(
            red: 27.0 / 255.0,
            green: 24.0 / 255.0,
            blue: 56.0 / 255.0,
            alpha: 1.0
        )
        webView.scrollView.backgroundColor = webView.backgroundColor

        guard
            let webRoot = Bundle.main.resourceURL?.appendingPathComponent("Web", isDirectory: true),
            let index = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "Web")
        else {
            assertionFailure("RoomRise web assets are missing. Run ios/prepare-ios.sh before building.")
            return webView
        }

        webView.loadFileURL(index, allowingReadAccessTo: webRoot)
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate {
        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            guard let url = navigationAction.request.url else {
                decisionHandler(.cancel)
                return
            }

            // The iOS wrapper is intentionally offline-only. Permit only bundled file URLs.
            decisionHandler(url.isFileURL ? .allow : .cancel)
        }
    }
}
