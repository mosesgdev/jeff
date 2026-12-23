// Generative UI in Jeff's answers on the iPhone, like the web (web/src/ui/views/chat/Artifact.tsx, Widget.tsx):
// a Claude artifact as a native card that opens its link, an HTML widget (`::preview`) in a WKWebView of its own,
// and the quiet line or link of any other directive. One set of views for every way into a session (Transcript for
// Jeff's chat and Bereich sessions, the T3 feed), through MarkdownText.
import SwiftUI
import UIKit
import WebKit

extension EnvironmentValues {
  /// Sends a widget's text as a turn in the session shown (after Alex's tap); nil = the widget's buttons do nothing.
  @Entry var widgetSend: ((String) -> Void)? = nil
  /// Changes when a turn of the session has ended: widgets read their file again (Hermes may have rewritten it).
  @Entry var chatEpoch = 0
}

/// A published Claude artifact: icon, title on one line (cut at the end), one quiet meta line; a tap opens the link
/// (Safari or the Claude app). The share token never shows.
struct ArtifactCard: View {
  let url: String
  let title: String
  let meta: String
  @Environment(\.openURL) private var openURL

  var body: some View {
    Button { if let u = URL(string: url) { openURL(u) } } label: {
      HStack(spacing: T.gap) {
        Image(systemName: "doc.richtext").font(.system(size: 16)).foregroundStyle(T.ink2)
          .frame(width: 32, height: 32)
          .background(T.chip, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        VStack(alignment: .leading, spacing: T.s05) {
          Text(title).font(T.ui).foregroundStyle(T.ink).lineLimit(1).truncationMode(.tail)
          Text(meta).font(T.meta).foregroundStyle(T.ink3).lineLimit(1).monospacedDigit()
        }
        Spacer(minLength: 0)
        Image(systemName: "arrow.up.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(T.ink3)
      }
      .padding(.leading, T.s2).padding(.trailing, T.s3).frame(minHeight: 52)
      .frame(maxWidth: 420, alignment: .leading)
      .background(T.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
      .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
    .buttonStyle(CardPress())
    .contextMenu {
      Button { if let u = URL(string: url) { openURL(u) } } label: { Label("Öffnen", systemImage: "arrow.up.right") }
      Button { UIPasteboard.general.string = url } label: { Label("Link kopieren", systemImage: "doc.on.doc") }
    }
    .accessibilityLabel("Claude-Artefakt: \(title)")
    .accessibilityHint("Öffnet den Link")
  }
}

/// A small give on press (a whole card: 0.98, not the 0.96 of a small button); none with Reduce Motion.
private struct CardPress: ButtonStyle {
  @Environment(\.accessibilityReduceMotion) private var still
  func makeBody(configuration c: Configuration) -> some View {
    c.label.scaleEffect(c.isPressed && !still ? 0.98 : 1).animation(.easeOut(duration: 0.15), value: c.isPressed)
  }
}

/// The line of a file the chat cannot show (the web's "nicht erreichbar"), the path on a long press.
struct QuietFileLine: View {
  let path: String
  let text: String
  var icon = "doc"
  var body: some View {
    HStack(spacing: T.gapIcon) {
      Image(systemName: icon).font(.system(size: 13)).foregroundStyle(T.ink3)
      Text(text).font(T.meta).foregroundStyle(T.ink3).lineLimit(1).truncationMode(.middle)
    }
    .contextMenu { Text(path) }
    .accessibilityLabel(text)
  }
}

/// `::preview{file="/abs/x.html"}`: the widget, or "Name · nicht erreichbar".
struct WidgetBlock: View {
  let path: String
  let ok: Bool
  @Environment(\.mediaSession) private var session
  @Environment(\.mediaT3) private var t3
  @Environment(\.widgetSend) private var send
  @Environment(\.chatEpoch) private var epoch
  @Environment(\.softTail) private var growing
  @Environment(\.colorScheme) private var scheme
  @State private var html: String?
  @State private var bad = false
  @State private var height = WidgetDoc.startHeight
  private var name: String { (path as NSString).lastPathComponent.isEmpty ? "Widget" : (path as NSString).lastPathComponent }

  var body: some View {
    Group {
      if !ok || bad {
        QuietFileLine(path: path, text: "\(name) · nicht erreichbar")
      } else if session == nil && t3 == nil && GenUIMock.file(path) == nil {
        // A compact place without the session's files (an Eingang card): the widget lives in the session.
        QuietFileLine(path: path, text: "\(name) · Widget in der Session", icon: "square.grid.2x2")
      } else if let html {
        WidgetWeb(html: html, dark: scheme == .dark, height: $height, send: send)
          .frame(height: height)
          .frame(maxWidth: .infinity)
          .animation(.easeOut(duration: 0.2), value: height)
          .accessibilityLabel("Widget \(name)")
      } else {
        RoundedRectangle(cornerRadius: 12, style: .continuous).fill(T.chip.opacity(0.5)).frame(height: WidgetDoc.startHeight)
      }
    }
    // Read when the answer stands (mid-turn the file is often half written) and again after each turn.
    .task(id: "\(path)|\(epoch)|\(growing)") {
      if let demo = GenUIMock.file(path) { html = demo; return }
      guard ok, !growing, session != nil || t3 != nil else { return }
      var req = URLRequest(url: MediaFile.url(path, session: session, t3: t3))
      req.cachePolicy = .reloadIgnoringLocalCacheData
      guard let (data, res) = try? await API.uploads.data(for: req), (res as? HTTPURLResponse)?.statusCode == 200,
            data.count <= WidgetDoc.maxBytes, let text = String(data: data, encoding: .utf8), !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      else { if html == nil { bad = true }; return }
      if text != html { html = text }
    }
  }
}

/// The WKWebView of one widget: its own non-persistent data store, no navigation away from the document, no new
/// windows, no scrolling of its own (its height follows the content), transparent on the chat ground.
struct WidgetWeb: UIViewRepresentable {
  let html: String
  let dark: Bool
  @Binding var height: Double
  let send: ((String) -> Void)?

  func makeCoordinator() -> Coordinator { Coordinator() }

  func makeUIView(context: Context) -> WKWebView {
    let c = context.coordinator
    let cfg = WKWebViewConfiguration()
    cfg.websiteDataStore = .nonPersistent()
    cfg.preferences.javaScriptCanOpenWindowsAutomatically = false
    cfg.userContentController.add(WeakHandler(c), name: "jeff")
    cfg.dataDetectorTypes = []
    let web = WKWebView(frame: .zero, configuration: cfg)
    web.isOpaque = false
    web.backgroundColor = .clear
    web.scrollView.backgroundColor = .clear
    web.scrollView.isScrollEnabled = false
    web.scrollView.bounces = false
    web.navigationDelegate = c
    web.uiDelegate = c
    web.isInspectable = false
    // A real tap: the only thing that lets a widget send (WidgetDoc.check).
    let tap = UITapGestureRecognizer(target: c, action: #selector(Coordinator.tapped))
    tap.cancelsTouchesInView = false
    tap.delegate = c
    web.addGestureRecognizer(tap)
    c.web = web
    return web
  }

  func updateUIView(_ web: WKWebView, context: Context) {
    let c = context.coordinator
    c.send = send
    c.onHeight = { h in if abs(h - height) > 2 { height = h } }
    let css = Self.css(dark: dark)
    if c.html != html {
      c.html = html
      c.css = css
      c.loaded = true
      web.loadHTMLString(WidgetDoc.document(html, css: css), baseURL: nil)
    } else if c.css != css {
      // A theme change goes in place: the widget keeps its state.
      c.css = css
      let js = (try? JSONEncoder().encode(css)).flatMap { String(data: $0, encoding: .utf8) } ?? "\"\""
      web.evaluateJavaScript("window.__jeffTheme&&window.__jeffTheme(\(js))")
    }
  }

  /// Exactly the offered width: the web view's own size (its content after a resize) must never widen the bubble.
  func sizeThatFits(_ proposal: ProposedViewSize, uiView: WKWebView, context: Context) -> CGSize? {
    // An ideal-size question (nil or infinite width) gets no width at all: the frame around it takes the column.
    let w = proposal.width.flatMap { $0.isFinite ? $0 : nil } ?? 0
    return CGSize(width: w, height: height)
  }

  static func dismantleUIView(_ web: WKWebView, coordinator: Coordinator) {
    web.configuration.userContentController.removeScriptMessageHandler(forName: "jeff")
  }

  /// Jeff's tokens (Design/Theme.swift) resolved for the scheme, under the names widgets write against.
  static func css(dark: Bool) -> String {
    let traits = UITraitCollection(userInterfaceStyle: dark ? .dark : .light)
    func hex(_ c: Color) -> String {
      var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
      UIColor(c).resolvedColor(with: traits).getRed(&r, green: &g, blue: &b, alpha: &a)
      return String(format: "#%02x%02x%02x", Int(round(r * 255)), Int(round(g * 255)), Int(round(b * 255)))
    }
    let vars = [("--foreground", hex(T.ink)), ("--muted-foreground", hex(T.ink2)), ("--accent", hex(T.ink)), ("--border", hex(T.hair)), ("--card", hex(T.surface))]
    return WidgetDoc.themeCSS(vars: vars, font: "-apple-system, system-ui, sans-serif", dark: dark)
  }

  @MainActor final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, UIGestureRecognizerDelegate {
    weak var web: WKWebView?
    var html: String?
    var css = ""
    var loaded = false
    var send: ((String) -> Void)?
    var onHeight: ((Double) -> Void)?
    private var tapAt: Date?
    private var usedTap: Date?
    private var lastSend: Date?

    @objc func tapped() { tapAt = Date() }
    func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
      guard message.webView === web, let m = message.body as? [String: Any], let type = m["type"] as? String else { return }
      if type == "size", let h = m["height"] as? Double, h.isFinite, h > 0 {
        onHeight?(min(WidgetDoc.maxHeight, max(WidgetDoc.minHeight, h.rounded())))
        return
      }
      guard type == "send" else { return }
      var ack = #"{ok:false,error:"undelivered"}"#
      switch WidgetDoc.check(text: m["text"], tapAt: tapAt, usedTap: usedTap, lastSend: lastSend) {
      case .ok(let text):
        if let send {
          usedTap = tapAt
          lastSend = Date()
          send(text)
          ack = "{ok:true}"
        }
      case .refused(let why):
        ack = "{ok:false,error:\"\(why)\"}"
      }
      if let id = m["id"] as? Int { web?.evaluateJavaScript("window.__jeffAck&&window.__jeffAck(\(id),\(ack))") }
    }

    // Only the document itself loads; a link in the widget goes nowhere (no navigation away, no new windows).
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
      let u = action.request.url?.absoluteString ?? ""
      return action.targetFrame?.isMainFrame == true && (u == "about:blank" || u.isEmpty) && action.navigationType == .other ? .allow : .cancel
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }
  }

  /// The content controller keeps its handlers strongly; this keeps the coordinator out of that cycle.
  final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: (any WKScriptMessageHandler)?
    init(_ t: any WKScriptMessageHandler) { target = t }
    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) { target?.userContentController(ucc, didReceive: message) }
  }
}

/// Debug builds only: `defaults write dev.mosesgdev.jeff JeffMockGenUI -bool YES` adds a made-up answer with an
/// artifact card, a widget (its HTML from here, not the server) and an unknown directive to every transcript, to check
/// how they render from every way in without asking Jeff. The widget's buttons then send nothing.
enum GenUIMock {
  static let path = "/Users/demo/projects/muster/umsatz.html"
  static var on: Bool {
    #if DEBUG
    UserDefaults.standard.bool(forKey: "JeffMockGenUI")
    #else
    false
    #endif
  }
  static var lines: [ChatLine] {
    guard on else { return [] }
    return [ChatLine(id: "mock-genui", role: .jeff, text: """
    Die Fragen für das Gespräch mit der Muster GmbH stehen als Artefakt:
    ::artifact{url="https://claude.ai/artifact/Xy7Qm2Pd9LkT4vWn8RbZ3c" title="Muster GmbH: Fragen für unser Gespräch am Donnerstag mit allen offenen Punkten" kind="document"}
    Und die Umsätze je Quartal als Widget:
    ::preview{file="\(path)"}
    Tippe auf **Q4 im Detail**, dann rechne ich das Quartal nach.
    ::status{title="Entwurf liegt im Projektordner"}
    """)]
  }
  static func file(_ p: String) -> String? {
    guard on, p == path else { return nil }
    return """
    <!doctype html><html><head><style>
    .c{display:flex;flex-direction:column;gap:6px;padding:2px 0}.r{display:grid;grid-template-columns:40px 1fr 56px;align-items:center;gap:8px;font-size:15px}
    .b{height:14px;border-radius:4px;background:var(--accent);opacity:.85}.l{color:var(--muted-foreground)}.n{text-align:right;font-variant-numeric:tabular-nums}
    .a{display:flex;gap:8px;margin-top:10px}button{font:inherit;font-size:15px;color:var(--foreground);background:var(--card);border:1px solid var(--border);border-radius:10px;padding:7px 12px}
    h3{font-size:15px;font-weight:600;margin:0 0 6px}</style></head><body><div class="c"><h3>Umsatz 2026 je Quartal</h3><div id="rows"></div>
    <div class="a"><button id="more">Monate zeigen</button><button data-hermes-send="Zeig mir Q4 im Detail">Q4 im Detail</button></div></div>
    <script>var q=[["Q1",42],["Q2",58],["Q3",64],["Q4",80]];function draw(l){var m=Math.max.apply(null,l.map(function(x){return x[1]}));rows.innerHTML=l.map(function(x){return '<div class="r"><span class="l">'+x[0]+'</span><div class="b" style="width:'+Math.round(x[1]/m*100)+'%"></div><span class="n">'+x[1]+' T€</span></div>'}).join("")}
    draw(q);more.onclick=function(){draw(["Jan","Feb","Mär","Apr","Mai","Jun","Jul","Aug","Sep","Okt","Nov","Dez"].map(function(m,i){return [m,12+((i*7)%11)+i]}))};</script></body></html>
    """
  }
}
