// Jeff, live: the approved 3D figure with the white chef's hat (web/src/ui/jeffAvatar.ts, the same code as on the
// Mac, copied by ios/scripts/sync-avatar.sh), drawn in a small transparent web view (Resources/Avatar/avatar.html).
// Modes: idle (looks around now and then, stands still in between), work (a session runs: keeps moving at 30 fps),
// need (something waits for Alex: a nod every 4 s and the blue dot), done (a short hop). Cheap at rest like the web
// (DESIGN.md "Jeff avatar"): once the motion has died down the page paints one last frame and stops until the next
// gesture; it pauses off screen, in the background and with Reduce Motion. All web views share one web process.
// Until the figure has drawn (and if WebGL is missing) the still JeffFace (Chrome.swift) stands in its place.
import SwiftUI
import WebKit

enum JeffMode: String { case idle, work, need, done }

extension EnvironmentValues {
  /// False on a tab that is not shown (RootView keeps all four alive under the shown one): figures there stop.
  @Entry var tabShown = true
}

struct JeffAvatar: View {
  var size: CGFloat
  var mode: JeffMode = .idle
  @State private var drawn = false

  var body: some View {
    ZStack(alignment: .bottomTrailing) {
      JeffFace(size: size).opacity(drawn ? 0 : 1)
      JeffFigure(size: size, mode: mode, drawn: $drawn)
        .frame(width: size, height: size)
        .opacity(drawn ? 1 : 0)
      if mode == .need {
        Circle().fill(T.blue)
          .overlay(Circle().strokeBorder(T.ground, lineWidth: max(1.5, size * 0.03)))
          // bottom right of the head, as on the web (.rd-jbd), clear of the hat
          .frame(width: max(8, size * 0.14), height: max(8, size * 0.14))
          .offset(x: -size * 0.17, y: -size * 0.15)
          .transition(.modifier(active: BadgeIn(on: false), identity: BadgeIn(on: true)))
      }
    }
    .frame(width: size, height: size)
    .animation(.easeOut(duration: 0.18), value: drawn)
    .animation(.spring(duration: 0.3, bounce: 0), value: mode == .need)
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }
}

/// The blue dot comes and goes like a contextual icon: scale 0.25 → 1, opacity 0 → 1, blur 4 → 0.
private struct BadgeIn: ViewModifier {
  var on: Bool
  func body(content: Content) -> some View {
    content.scaleEffect(on ? 1 : 0.25).opacity(on ? 1 : 0).blur(radius: on ? 0 : 4)
  }
}

/// The web view with the figure. Talks to the page only when mode, look or size change.
private struct JeffFigure: UIViewRepresentable {
  var size: CGFloat
  var mode: JeffMode
  @Binding var drawn: Bool
  @Environment(\.colorScheme) private var scheme
  @Environment(\.tabShown) private var shown

  /// One configuration for every figure: one web content process, no data store on disk.
  @MainActor static let config: WKWebViewConfiguration = {
    let c = WKWebViewConfiguration()
    c.websiteDataStore = .nonPersistent()
    c.suppressesIncrementalRendering = true
    return c
  }()

  func makeUIView(context: Context) -> WKWebView {
    let v = WKWebView(frame: CGRect(x: 0, y: 0, width: size, height: size), configuration: Self.config)
    v.isOpaque = false
    v.backgroundColor = .clear
    v.scrollView.backgroundColor = .clear
    v.scrollView.isScrollEnabled = false
    v.scrollView.contentInsetAdjustmentBehavior = .never
    v.isUserInteractionEnabled = false
    v.navigationDelegate = context.coordinator
    if let url = Bundle.main.url(forResource: "avatar", withExtension: "html") {
      v.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
    }
    return v
  }

  func updateUIView(_ v: WKWebView, context: Context) {
    let c = context.coordinator
    c.onDrawn = { ok in if drawn != ok { drawn = ok } }
    if c.hidden != !shown { c.hidden = !shown; c.applyHidden(v) }
    let next = Look(mode: mode.rawValue, dark: scheme == .dark, size: Int(size.rounded()))
    // SwiftUI updates often (a list scrolling); only a real change reaches the page.
    guard next != c.state else { return }
    c.state = next
    c.apply(v)
  }

  /// Leaving the screen frees the page (its WebGL context and timers) at once.
  static func dismantleUIView(_ v: WKWebView, coordinator: Coordinator) {
    v.stopLoading()
    v.navigationDelegate = nil
    v.loadHTMLString("", baseURL: nil)
  }

  func makeCoordinator() -> Coordinator { Coordinator() }

  struct Look: Equatable { var mode: String; var dark: Bool; var size: Int }

  @MainActor final class Coordinator: NSObject, WKNavigationDelegate {
    var state: Look?
    var hidden = false
    var loaded = false
    var onDrawn: (Bool) -> Void = { _ in }

    func apply(_ v: WKWebView) {
      guard loaded, let s = state else { return }
      v.callAsyncJavaScript("return await jeff(mode, dark, size)", arguments: ["mode": s.mode, "dark": s.dark, "size": s.size], in: nil, in: .page) { [weak self] r in
        if case .success(let ok) = r { self?.onDrawn((ok as? Bool) ?? false) }
      }
    }

    func applyHidden(_ v: WKWebView) {
      guard loaded else { return }
      v.evaluateJavaScript("jeffHidden(\(hidden))")
    }

    func webView(_ v: WKWebView, didFinish _: WKNavigation!) {
      guard v.url?.lastPathComponent == "avatar.html" else { return }
      loaded = true
      if hidden { applyHidden(v) }
      apply(v)
    }

    /// The web process went away (memory pressure): show the still and load the page again.
    func webViewWebContentProcessDidTerminate(_ v: WKWebView) {
      loaded = false
      onDrawn(false)
      v.reload()
    }
  }
}
