// The approved 3D Jeff (web/src/ui/jeffAvatar.ts), the same figure as in the Mac app, drawn in a small
// transparent web view. Modes: idle, work (a session runs), need (something waits for Alex), done.
import SwiftUI
import WebKit

enum JeffMode: String { case idle, work, need, done }

struct JeffAvatar: UIViewRepresentable {
  var size: CGFloat
  var mode: JeffMode = .idle
  @Environment(\.colorScheme) private var scheme

  func makeUIView(context: Context) -> WKWebView {
    let v = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
    v.isOpaque = false
    v.backgroundColor = .clear
    v.scrollView.backgroundColor = .clear
    v.scrollView.isScrollEnabled = false
    v.navigationDelegate = context.coordinator
    if let url = Bundle.main.url(forResource: "avatar", withExtension: "html") {
      v.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
    }
    return v
  }

  func updateUIView(_ v: WKWebView, context: Context) {
    let next = (mode.rawValue, scheme == .dark, Int(size))
    // Only talk to the page when something changed (SwiftUI updates often, e.g. while a list scrolls).
    guard next != context.coordinator.state || !context.coordinator.applied else { return }
    context.coordinator.state = next
    context.coordinator.apply(v)
  }

  /// Leaving the screen frees the page (its WebGL context and timers) at once.
  static func dismantleUIView(_ v: WKWebView, coordinator: Coordinator) {
    v.stopLoading()
    v.navigationDelegate = nil
    v.loadHTMLString("", baseURL: nil)
  }

  func makeCoordinator() -> Coordinator { Coordinator() }

  final class Coordinator: NSObject, WKNavigationDelegate {
    var state: (String, Bool, Int) = ("idle", false, 100)
    var loaded = false
    var applied = false
    func apply(_ v: WKWebView) {
      guard loaded else { return }
      applied = true
      v.evaluateJavaScript("jeff('\(state.0)', \(state.1), \(state.2))")
    }
    func webView(_ v: WKWebView, didFinish _: WKNavigation!) { loaded = true; apply(v) }
  }
}
