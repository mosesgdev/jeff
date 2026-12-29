// One page of the iPad's browser (Views/PadDoc.swift): a WKWebView with its own lasting store, so a login stays, and
// nothing of Jeff's in it: no device cookie, no header, no script and no message handler. Its address is never logged,
// and is shown only without a share token (Core/Links.swift).
import SwiftUI
import WebKit

/// Why a page is not there, in words.
enum WebFail: Equatable {
  case offline, noHost, silent, unsafe, crashed, http(Int), other

  init(_ e: Error) {
    switch (e as? URLError)?.code {
    case .notConnectedToInternet, .dataNotAllowed, .internationalRoamingOff: self = .offline
    case .cannotFindHost, .dnsLookupFailed: self = .noHost
    case .timedOut, .cannotConnectToHost, .networkConnectionLost: self = .silent
    case .secureConnectionFailed, .serverCertificateUntrusted, .serverCertificateHasBadDate, .serverCertificateHasUnknownRoot, .serverCertificateNotYetValid,
         .clientCertificateRejected, .clientCertificateRequired, .appTransportSecurityRequiresSecureConnection: self = .unsafe
    default: self = .other
    }
  }
  var icon: String {
    switch self { case .offline: "wifi.slash"; case .unsafe: "lock.slash"; default: "exclamationmark.triangle" }
  }
  func title(_ host: String) -> String {
    let site = host.isEmpty ? "Die Seite" : host
    switch self {
    case .offline: return "Keine Internetverbindung"
    case .noHost: return "\(site) gibt es nicht"
    case .silent: return "\(site) antwortet nicht"
    case .unsafe: return "Keine sichere Verbindung"
    case .crashed: return "Die Seite ist abgestürzt"
    case .http(let c): return Self.http(c, host)
    case .other: return "Die Seite lässt sich nicht laden"
    }
  }
  var text: String {
    switch self {
    case .offline: "Prüfe WLAN oder Mobilfunk."
    case .noHost: "Prüfe die Adresse."
    case .silent: "Versuch es gleich noch einmal."
    case .unsafe: "Das Zertifikat der Seite stimmt nicht."
    case .crashed: "Eingaben auf der Seite sind weg."
    case .http, .other: "Versuch es noch einmal oder öffne die Seite in Safari."
    }
  }
  static func http(_ code: Int, _ host: String) -> String {
    // Google lets nobody sign in inside another app; Jeff does not pretend to be Safari.
    if host == "accounts.google.com" { return "Google erlaubt die Anmeldung nur in Safari" }
    switch code {
    case 401, 403: return "Kein Zugriff auf diese Seite (\(code))"
    case 404, 410: return "Diese Seite gibt es nicht (\(code))"
    case 500...: return "Der Server hat einen Fehler (\(code))"
    default: return "Die Seite meldet Fehler \(code)"
    }
  }
}

/// A question the page asks. It lies over the page alone: the chat stays usable, and closing the page answers it.
@MainActor @Observable final class WebAsk: Identifiable {
  enum Kind { case alert, confirm, prompt, app }
  let kind: Kind, host: String, text: String
  var field: String
  @ObservationIgnored private var reply: ((String?) -> Void)?
  init(_ kind: Kind, host: String, text: String, field: String = "", reply: @escaping (String?) -> Void) {
    self.kind = kind; self.host = host; self.text = Links.shown(text); self.field = field; self.reply = reply
  }
  /// nil = Abbrechen. Only the first answer counts: WebKit waits for exactly one.
  func answer(_ s: String?) { let r = reply; reply = nil; r?(s) }
}

/// A file the page hands over.
@MainActor @Observable final class WebFile: NSObject, WKDownloadDelegate {
  private(set) var name = "Datei"
  private(set) var part = 0.0
  private(set) var file: URL?
  private(set) var failed = false
  @ObservationIgnored let request: URLRequest?
  @ObservationIgnored private let download: WKDownload
  @ObservationIgnored private var watch: NSKeyValueObservation?
  @ObservationIgnored private var dir: URL?
  @ObservationIgnored private var gone = false

  init(_ d: WKDownload) {
    download = d
    request = d.originalRequest
    super.init()
    d.delegate = self
    watch = d.progress.observe(\.fractionCompleted) { [weak self] p, _ in
      let f = p.fractionCompleted
      Task { @MainActor in self?.part = f }
    }
  }
  /// Ends it and takes the file away.
  func drop() {
    gone = true
    if file == nil, !failed { download.cancel { _ in } }
    if let dir { try? FileManager.default.removeItem(at: dir) }
  }
  func download(_: WKDownload, decideDestinationUsing _: URLResponse, suggestedFilename: String) async -> URL? {
    guard !gone else { return nil }
    let safe = (suggestedFilename as NSString).lastPathComponent
    name = safe.isEmpty || safe == "/" || safe.hasPrefix("..") ? "Datei" : safe
    let d = FileManager.default.temporaryDirectory.appendingPathComponent("web-\(UUID().uuidString)")
    guard (try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)) != nil else { return nil }
    dir = d
    return d.appendingPathComponent(name)
  }
  func downloadDidFinish(_: WKDownload) { file = dir?.appendingPathComponent(name) }
  func download(_: WKDownload, didFailWithError _: Error, resumeData _: Data?) { failed = true }
}

@MainActor @Observable final class WebTab: NSObject, Identifiable {
  let id = UUID().uuidString
  private(set) var title = ""
  private(set) var url: URL?
  private(set) var canBack = false
  private(set) var canForward = false
  private(set) var loading = false
  private(set) var progress = 0.0
  /// Something of the page stands on screen; before that the pane keeps its own ground, never a white area.
  private(set) var painted = false
  private(set) var failure: WebFail?
  /// The page came, but its server reports an error.
  private(set) var code: Int?
  private(set) var ask: WebAsk?
  private(set) var file: WebFile?

  /// A page failed over one that is still there.
  private(set) var behind = false
  /// On the way to a page that has not come yet: the web view still has the title of the one before.
  @ObservationIgnored private var coming = false

  @ObservationIgnored private(set) var web: WKWebView?
  /// The view on screen that shows it.
  @ObservationIgnored weak var holder: UIView?
  @ObservationIgnored private weak var docs: PadDocs?
  /// The link that was asked for, until Alex goes on from it: the same link again leads back here.
  @ObservationIgnored private var asked: URL?
  @ObservationIgnored private var kept: Any?
  @ObservationIgnored private var watches: [NSKeyValueObservation] = []
  @ObservationIgnored private var touched = Date.distantPast
  @ObservationIgnored private var toning: Task<Void, Never>?
  @ObservationIgnored private var landed = Date.distantFuture
  @ObservationIgnored private var crashed = false
  @ObservationIgnored fileprivate var seen = Date.distantPast

  /// The page's name and where it comes from, without a token.
  var name: String {
    let t = Links.shown(title).trimmingCharacters(in: .whitespacesAndNewlines)
    return t.isEmpty ? (host.isEmpty ? "Neue Seite" : host) : t
  }
  var host: String { Links.host(url) }

  init(_ u: URL, _ docs: PadDocs) {
    self.docs = docs
    super.init()
    url = u
    asked = u
  }
  /// A window the page itself opened: WebKit loads it, with the page's own configuration.
  private init(_ u: URL?, _ docs: PadDocs, _ c: WKWebViewConfiguration) {
    self.docs = docs
    super.init()
    url = u
    build(c)
  }

  // MARK: Its web view

  /// The browser's own store: lasting, and apart from the app's cookies. The default store is not (it shares its
  /// cookies with the app, and Jeff's device token is one of them).
  static let store = WKWebsiteDataStore(forIdentifier: UUID(uuidString: "6A65FF00-B205-4E72-9A1C-1BAD0B205E12")!)

  static func config() -> WKWebViewConfiguration {
    let c = WKWebViewConfiguration()
    c.websiteDataStore = store
    c.preferences.javaScriptCanOpenWindowsAutomatically = false
    c.preferences.isElementFullscreenEnabled = true
    c.allowsInlineMediaPlayback = true
    c.mediaTypesRequiringUserActionForPlayback = .audio
    return c
  }

  private func build(_ c: WKWebViewConfiguration) {
    let w = WKWebView(frame: CGRect(x: 0, y: 0, width: 600, height: 700), configuration: c)
    w.navigationDelegate = self
    w.uiDelegate = self
    w.allowsBackForwardNavigationGestures = true
    let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
    tap.cancelsTouchesInView = false
    tap.delegate = self
    w.addGestureRecognizer(tap)
    web = w
    func on<V>(_ k: KeyPath<WKWebView, V>) -> NSKeyValueObservation {
      w.observe(k) { [weak self] _, _ in MainActor.assumeIsolated { self?.pull() } }
    }
    watches = [on(\.title), on(\.url), on(\.canGoBack), on(\.canGoForward), on(\.isLoading), on(\.estimatedProgress)]
    Self.live.append(Weak(tab: self))
    Self.listen
  }
  private func pull() {
    guard let w = web else { return }
    if !coming, failure == nil, let t = w.title, t != title, !(t.isEmpty && w.isLoading) { title = t }
    if let u = w.url, u != url, failure == nil {
      // A page that changes its own address long after it came: Alex went on inside it.
      if !w.isLoading, Date().timeIntervalSince(landed) > 2 { asked = nil }
      url = u
    }
    if canBack != w.canGoBack { canBack = w.canGoBack }
    if canForward != w.canGoForward { canForward = w.canGoForward }
    if loading != w.isLoading { loading = w.isLoading }
    if progress != w.estimatedProgress { progress = w.estimatedProgress }
  }

  /// It comes to the front: with a page that is still there, else loaded again where it was.
  func wake() {
    seen = Date()
    if web == nil {
      build(Self.config())
      if let k = kept { kept = nil; web?.interactionState = k }
      if web?.isLoading != true, let u = url ?? asked { request(u) }
    } else if crashed, failure == nil { retry() }
    crashed = false
    Self.tidy()
  }
  /// Out of memory, its history and place remembered.
  func sleep() {
    guard let w = web, ask == nil, file.map({ $0.file != nil || $0.failed }) ?? true else { return }
    if failure == nil { kept = w.interactionState }
    unhook()
    failure = nil
    painted = false; loading = false; progress = 0
  }
  /// Closed: every question answered, every file gone.
  func shut() {
    ask?.answer(nil)
    file?.drop(); file = nil
    unhook()
  }
  private func unhook() {
    watches = []
    toning?.cancel()
    web?.stopLoading()
    web?.navigationDelegate = nil; web?.uiDelegate = nil
    web?.removeFromSuperview()
    web = nil
  }

  // MARK: Down to the edge

  /// WebKit ends the page above the home indicator, so its own fixed bars stay free to tap. A page exactly as tall as the
  /// window (an artifact) left a white strip there: the strip takes the colour of the page's last rows. A longer page
  /// runs under it by itself. Looked at again a few times, such pages build themselves after loading
  /// (also after a tap, another size, light and dark).
  func tone() {
    toning?.cancel()
    toning = Task { [weak self] in
      var gone = 0.0
      for t in [0.3, 1, 3, 8] {
        try? await Task.sleep(for: .seconds(t - gone)); gone = t
        guard !Task.isCancelled, let self, let w = self.web, w.window != nil else { return }
        await Self.tone(w)
      }
    }
  }
  private static func tone(_ w: WKWebView) async {
    let low = w.safeAreaInsets.bottom, end = w.bounds.height - low
    guard low > 0, w.bounds.width > 0, w.scrollView.contentSize.height <= end + 1 else { w.underPageBackgroundColor = nil; return }
    let c = WKSnapshotConfiguration()
    c.rect = CGRect(x: 0, y: end - 5, width: w.bounds.width, height: 4)
    guard let i = try? await w.takeSnapshot(configuration: c), let k = i.mostlyOf else { return }
    w.underPageBackgroundColor = k
  }

  // MARK: Going somewhere

  func shows(_ u: URL) -> Bool { Links.same(u, asked) || Links.same(u, url) }
  func load(_ u: URL) { asked = u; url = u; title = ""; code = nil; if web == nil { wake() } else { request(u) } }
  private func request(_ u: URL) {
    // From a notice to the next page over the ground, not over the white of the page that failed.
    if failure != nil { painted = false }
    failure = nil; coming = true
    web?.load(URLRequest(url: u, timeoutInterval: 30))
  }
  func back() {
    asked = nil
    // The page before a failed one is still there, under the notice.
    if behind, let w = web { behind = false; failure = nil; painted = true; url = w.url; title = w.title ?? ""; return }
    web?.goBack()
  }
  func forward() { asked = nil; web?.goForward() }
  func retry() {
    let from = failure
    failure = nil; code = nil
    if from != nil { painted = false }
    // A page that never came has no address in the web view: ask for it again.
    if let w = web, w.url != nil, from == nil || from == .crashed { w.reload() }
    else if let u = url ?? asked { request(u) }
  }
  func retryFile() {
    guard let r = file?.request, let w = web else { return }
    file?.drop(); file = nil
    Task { take(await w.startDownload(using: r)) }
  }
  func dropFile() { file?.drop(); file = nil }
  private func take(_ d: WKDownload) { file?.drop(); file = WebFile(d) }

  @objc private func tapped() { touched = Date(); tone() }
  /// A finger was on the page just now; a script that clicks for itself has none.
  private var byHand: Bool { Date().timeIntervalSince(touched) < 2 }

  private func question(_ kind: WebAsk.Kind, _ host: String, _ text: String, _ field: String = "") async -> String? {
    // One at a time. A second one (from a frame) gets "Abbrechen".
    guard ask == nil, web != nil else { return nil }
    return await withCheckedContinuation { c in
      ask = WebAsk(kind, host: host, text: text, field: field) { [weak self] s in self?.ask = nil; c.resume(returning: s) }
    }
  }
  /// A link to another app, or into a call: at once after a tap, else only if Alex says so.
  private func out(_ u: URL) {
    guard Links.way(u) == .outside else { return }
    if byHand { docs?.outside(u); return }
    Task { if await question(.app, host, "") != nil { docs?.outside(u) } }
  }

  // MARK: Memory

  private struct Weak { weak var tab: WebTab? }
  private static var live: [Weak] = []
  /// Pages that stay loaded behind the ones in front.
  static let spare = 3
  private static let listen: Void = {
    NotificationCenter.default.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated { for t in WebTab.loaded where t.web?.window == nil { t.sleep() } }
    }
    NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated { for t in WebTab.loaded where t.crashed && t.web?.window != nil { t.wake() } }
    }
  }()
  static var loaded: [WebTab] {
    live.removeAll { $0.tab?.web == nil }
    return live.compactMap(\.tab)
  }
  private static func tidy() {
    let behind = loaded.filter { t in t.docs?.page !== t }.sorted { $0.seen > $1.seen }
    for t in behind.dropFirst(spare) { t.sleep() }
  }
}

// MARK: - What the page may do

extension WebTab: WKNavigationDelegate, WKUIDelegate, UIGestureRecognizerDelegate {
  func gestureRecognizer(_: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer) -> Bool { true }

  func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction) async -> WKNavigationActionPolicy {
    guard let u = a.request.url else { return .cancel }
    let main = a.targetFrame?.isMainFrame ?? true, link = a.navigationType == .linkActivated
    switch u.scheme?.lowercased() {
    case "http", "https":
      if a.shouldPerformDownload { return .download }
      if link, Links.meeting(u) { out(u); return .cancel }
      guard main, a.targetFrame != nil else { return .allow }
      if [.linkActivated, .formSubmitted, .formResubmitted, .backForward].contains(a.navigationType) { asked = nil }
      // A tapped link to another site could open that site's app: loaded from here it stays in Jeff.
      if link, a.request.httpMethod == "GET", let h = u.host(), h != w.url?.host() { w.load(a.request); return .cancel }
      return .allow
    case "about": return .allow
    case "blob": return a.shouldPerformDownload ? .download : .allow
    case "data": return a.shouldPerformDownload ? .download : main ? .cancel : .allow
    default:
      if main || link { out(u) }
      return .cancel
    }
  }

  func webView(_: WKWebView, decidePolicyFor r: WKNavigationResponse) async -> WKNavigationResponsePolicy {
    let http = r.response as? HTTPURLResponse
    if http?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased().hasPrefix("attachment") == true { return .download }
    if !r.canShowMIMEType { return r.isForMainFrame ? .download : .cancel }
    if r.isForMainFrame {
      // A site's own "are you human" page comes as 403 and goes on by itself.
      let s = http?.statusCode ?? 200
      code = s >= 400 && http?.value(forHTTPHeaderField: "cf-mitigated") == nil ? s : nil
    }
    return .allow
  }
  func webView(_: WKWebView, navigationAction _: WKNavigationAction, didBecome d: WKDownload) { take(d) }
  func webView(_: WKWebView, navigationResponse _: WKNavigationResponse, didBecome d: WKDownload) { take(d) }

  func webView(_: WKWebView, didStartProvisionalNavigation _: WKNavigation!) { failure = nil; behind = false; coming = true; landed = .distantFuture }
  func webView(_: WKWebView, didCommit _: WKNavigation!) { painted = true; coming = false; pull() }
  func webView(_ w: WKWebView, didFinish _: WKNavigation!) {
    landed = Date()
    tone()
    guard let c = code else { return }
    // An error without a page of its own would be a white area.
    Task {
      let empty = (try? await w.evaluateJavaScript("!document.body||(!document.body.innerText.trim()&&!document.querySelector('img,svg,canvas,video,iframe'))")) as? Bool
      if empty == true, code == c { failure = .http(c) }
    }
  }
  func webView(_: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError e: Error) { failed(e) }
  func webView(_: WKWebView, didFail _: WKNavigation!, withError e: Error) { failed(e) }
  private func failed(_ e: Error) {
    let n = e as NSError
    coming = false
    // Stopped by the next click, or it became a file or a link to another app.
    if n.domain == NSURLErrorDomain && n.code == NSURLErrorCancelled || n.domain == "WebKitErrorDomain" { pull(); return }
    if let u = n.userInfo[NSURLErrorFailingURLErrorKey] as? URL { url = u }
    title = ""
    behind = web?.url != nil
    failure = WebFail(e)
  }
  func webViewWebContentProcessDidTerminate(_ w: WKWebView) {
    ask?.answer(nil)
    // iOS also ends pages nobody looks at: those come back by themselves.
    if w.window == nil || UIApplication.shared.applicationState != .active { crashed = true; painted = false }
    else { failure = .crashed }
  }

  // New windows are tabs.
  func webView(_: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures _: WKWindowFeatures) -> WKWebView? {
    guard let docs else { return nil }
    let u = a.request.url
    if let u, let s = u.scheme?.lowercased(), !s.isEmpty, s != "about", s != "blob" {
      switch Links.way(u) {
      case .never: return nil
      case .outside: out(u); return nil
      case .inside: if a.navigationType == .linkActivated, a.request.httpMethod == "GET" { docs.open(u); return nil }
      }
    }
    let t = WebTab(u, docs, c)
    docs.add(t)
    return t.web
  }
  func webViewDidClose(_: WKWebView) { docs?.close(id) }

  func webView(_: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo) async { _ = await question(.alert, f.securityOrigin.host, m) }
  func webView(_: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo) async -> Bool { await question(.confirm, f.securityOrigin.host, m) != nil }
  func webView(_: WKWebView, runJavaScriptTextInputPanelWithPrompt m: String, defaultText: String?, initiatedByFrame f: WKFrameInfo) async -> String? {
    await question(.prompt, f.securityOrigin.host, m, defaultText ?? "")
  }

  /// WebKit asks Alex for this site. Not while Jeff himself listens: one of the two would lose the microphone.
  func webView(_: WKWebView, decideMediaCapturePermissionsFor _: WKSecurityOrigin, initiatedBy _: WKFrameInfo, type _: WKMediaCaptureType) async -> WKPermissionDecision {
    AudioUse.shared.call || Dictation.shared.takes.contains { $0.phase == .recording } ? .deny : .prompt
  }

  /// A long press on a link. WebKit's own menu shows the whole address, and opens it in Safari.
  func webView(_: WKWebView, contextMenuConfigurationForElement e: WKContextMenuElementInfo) async -> UIContextMenuConfiguration? {
    guard let u = e.linkURL, Links.way(u) != .never else { return nil }
    let inside = Links.way(u) == .inside
    return UIContextMenuConfiguration(actionProvider: { [weak self] _ in
      UIMenu(children: [
        UIAction(title: inside ? "In neuem Tab öffnen" : "Öffnen", image: UIImage(systemName: inside ? "plus.square.on.square" : "arrow.up.right")) { _ in
          if inside { self?.docs?.open(u) } else { self?.docs?.outside(u) }
        },
        UIAction(title: "Link kopieren", image: UIImage(systemName: "doc.on.doc")) { _ in UIPasteboard.general.string = u.absoluteString },
      ])
    })
  }
}

extension UIImage {
  /// The colour most of its pixels have.
  var mostlyOf: UIColor? {
    guard let g = cgImage else { return nil }
    let w = g.width, h = g.height
    var px = [UInt32](repeating: 0, count: w * h)
    guard w * h > 0, let c = CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
    c.draw(g, in: CGRect(x: 0, y: 0, width: w, height: h))
    guard let k = Dictionary(grouping: px, by: { $0 }).max(by: { $0.value.count < $1.value.count })?.key, k >> 24 == 255 else { return nil }
    return UIColor(red: CGFloat(k & 255) / 255, green: CGFloat(k >> 8 & 255) / 255, blue: CGFloat(k >> 16 & 255) / 255, alpha: 1)
  }
}
