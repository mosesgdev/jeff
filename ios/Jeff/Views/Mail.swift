// Mail on the phone: what waits for Alex, the whole inbox, starred and sent, with search. A thread reads
// as cards (the newest open, older ones folded), Jeff's summary and draft on top. Replies go out only on
// Alex's tap and after the 8-second hold he can undo, like on the Mac.
import SwiftUI
import WebKit

struct MailView: View {
  @Environment(Store.self) private var store
  enum Folder: String, CaseIterable, Identifiable {
    case waiting, inbox, starred, sent
    var id: String { rawValue }
    var label: String { switch self { case .waiting: "Für dich"; case .inbox: "Posteingang"; case .starred: "Markiert"; case .sent: "Gesendet" } }
  }
  /// Inside another page's navigation (the Eingang's "weitere ohne Handlungsbedarf"): no own stack, inbox first.
  var embedded = false
  @Environment(PadNav.self) private var pad: PadNav?
  @State private var folder: Folder
  @State private var threads: [MailThread] = []
  @State private var loading = false
  @State private var more = true
  @State private var query = ""
  @State private var error: String?

  init(embedded: Bool = false) {
    self.embedded = embedded
    _folder = State(initialValue: embedded ? .inbox : .waiting)
  }

  private var shown: [MailThread] { folder == .waiting && query.isEmpty ? store.mailWaiting.reversed() : threads }

  var body: some View {
    if embedded { content.task { await load() } }
    else if let pad { PadListPage(side: pad.mail, empty: "Wähl links eine Mail", icon: "envelope") { content } }
    else { NavigationStack { content.navigationDestination(for: MailThread.self) { MailThreadView(thread: $0) } } }
  }

  private var content: some View {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          search
          Picker("Ordner", selection: $folder) {
            ForEach(Folder.allCases) { Text(pad != nil && $0 == .inbox ? "Eingang" : $0.label).tag($0) }
          }
          .pickerStyle(.segmented)
          .padding(.bottom, T.s3)
          if let error { Text(error).font(T.meta).foregroundStyle(T.red).rowInset().padding(.bottom, T.s2) }
          ForEach(shown, id: \.key) { t in
            RowLink(value: t, key: t.key) { MailListRow(thread: t, sent: folder == .sent) }.buttonStyle(.plain)
          }
          if shown.isEmpty && !loading {
            EmptyLine(text: folder == .waiting ? "Keine Mails für dich." : "Keine Mails.")
          }
          if loading { ProgressView().frame(maxWidth: .infinity).padding(.top, T.gapSec) }
          if (folder != .waiting || !query.isEmpty) && more && !threads.isEmpty && !loading {
            SeeAllRow(title: "Ältere laden") { Task { await load(append: true) } }
          }
        }
        .padding(.horizontal, T.pad).padding(.bottom, T.s6)
        .readingWidth(0)
      }
      .modifier(MailFrame(embedded: embedded, folder: folder.label))
      .onChange(of: query) { if query.isEmpty { Task { await load() } } }
      .onChange(of: folder) { Task { await load() } }
      .onChange(of: store.sessionsLoaded) { if pad != nil { Task { await load() } } }
      .refreshable { await store.refresh(); await load() }
  }

  private var search: some View {
    SearchField(prompt: "Mail durchsuchen", text: $query) { Task { await load() } }.padProbe(embedded ? "page.search" : "list.search")
  }

  private func load(append: Bool = false) async {
    if folder == .waiting && query.isEmpty { threads = []; return }
    loading = true; error = nil
    defer { loading = false }
    var q = "/api/mail/threads?limit=50"
    if !query.isEmpty { q += "&q=\(query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "")" }
    else { q += "&folder=\(folder == .waiting ? "inbox" : folder.rawValue)" }
    if append, let last = threads.last { q += "&before=\(Int(last.last_at))" }
    do {
      let rows = try await API.get(q, as: [MailThread].self)
      threads = append ? threads + rows : rows
      more = rows.count >= 50 && query.isEmpty
    } catch { self.error = error.localizedDescription }
  }
}

/// One thread as a plain row: the sender's face, sender and time, subject, a two-line snippet. Unread is
/// semibold ink, read is quiet. No background, no separator.
struct MailListRow: View {
  @Environment(Store.self) private var store
  let thread: MailThread
  var sent = false
  private var unread: Bool { (thread.unread ?? 0) > 0 }
  var body: some View {
    HStack(alignment: .top, spacing: T.gapBar) {
      Avatar(url: nil, name: thread.last_from, size: 36)
      VStack(alignment: .leading, spacing: T.s05) {
        HStack(spacing: T.gapIcon) {
          Text(thread.last_from).font(.body.weight(unread ? .semibold : .regular)).foregroundStyle(unread ? T.ink : T.read).lineLimit(1)
          if let n = thread.msg_count, n > 1 { Text("\(n)").font(T.micro).foregroundStyle(T.ink2) }
          Spacer(minLength: T.s15)
          if thread.has_attach == 1 { Image(systemName: "paperclip").font(.system(size: 12)).foregroundStyle(T.ink2) }
          if thread.starred == 1 { Image(systemName: "star.fill").font(.system(size: 12)).foregroundStyle(T.ink2) }
          Text(shortTime(thread.date)).font(T.meta).monospacedDigit().foregroundStyle(T.ink2)
        }
        Text(thread.subject.isEmpty ? "(ohne Betreff)" : thread.subject)
          .font(.subheadline.weight(unread ? .semibold : .regular)).foregroundStyle(unread ? T.ink : T.read).lineLimit(1)
        Text(thread.snippet).font(T.meta).foregroundStyle(T.ink2).lineLimit(2)
        if let area = store.area(thread.area) {
          HStack(spacing: T.gapIcon) { Swatch(color: areaColor(area, in: store.config?.areas ?? [])); Text(area.label) }
            .font(T.meta).foregroundStyle(T.ink2).padding(.top, T.s05)
        }
      }
    }
    .rowInset().padding(.vertical, T.s3)
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
  }
}

struct MailThreadView: View {
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  @Environment(\.isPresented) private var pushed
  @Environment(PadNav.self) private var pad: PadNav?
  let thread: MailThread
  @State private var detail: MailThreadDetail?
  @State private var open: Set<String> = []
  @State private var error: String?
  @State private var html: MailMessage?
  @State private var starred = false
  @State private var reply = ""
  @State private var actions = false
  @State private var acting: MailMessage?
  @State private var pendingOriginal: MailMessage?

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: T.s3) {
        Text(thread.subject.isEmpty ? "(ohne Betreff)" : thread.subject).font(T.title()).foregroundStyle(T.ink)
          .frame(maxWidth: .infinity, alignment: pad == nil ? .center : .leading).multilineTextAlignment(pad == nil ? .center : .leading)
          .padding(.horizontal, pad == nil ? T.padCtlSm : 0).padding(.bottom, T.s1)
        if let error { Text(error).font(T.meta).foregroundStyle(T.red) }
        if let s = detail?.jeff?.summary {
          AgentCard(who: "Jeff") {
            Text("Zusammenfassung").font(.system(size: 12, weight: .semibold)).foregroundStyle(T.ink3)
            MarkdownText(text: s.text)
          }
        }
        if detail == nil && error == nil { ProgressView().frame(maxWidth: .infinity).padding(.top, T.s8) }
        ForEach(detail?.messages ?? []) { m in
          MessageCard(message: m, open: open.contains(m.id), box: thread.box) {
            if open.contains(m.id) { open.remove(m.id) } else { open.insert(m.id) }
          } original: { html = m }
            .onLongPressGesture(minimumDuration: 0.35) { acting = m }
            .accessibilityAction(named: "Aktionen") { acting = m }
        }
        if let d = detail?.jeff?.draft {
          AgentCard(who: "Jeff") {
            Text("Antwortentwurf").font(.system(size: 12, weight: .semibold)).foregroundStyle(T.ink3)
            MarkdownText(text: d.text)
            Button("Entwurf übernehmen") { reply = d.text }
              .buttonStyle(PillButtonStyle(primary: false))
          }
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padProbe("page.text")
      .padding(.horizontal, T.padRowX).padding(.vertical, T.padRowY).padding(.bottom, T.s6)
      .readingWidth()
    }
    .scrollDismissesKeyboard(.interactively)
    .chatHead {
      ChatHeader(title: thread.last_from, avatar: AnyView(Avatar(url: nil, name: thread.last_from, size: T.headerAvatar))) {
        RoundButton(icon: "ellipsis", label: "Mehr") { actions = true }
      }
    }
    .buzzChat()
    .sheet(isPresented: $actions) {
      ActionSheet(tiles: [
        SheetAction(icon: starred ? "star.slash" : "star", label: starred ? "Entmarkieren" : "Markieren") {
          label(starred ? [] : ["STARRED"], starred ? ["STARRED"] : []); starred.toggle()
        },
        SheetAction(icon: "archivebox", label: "Archivieren") { label([], ["INBOX"]); leave() },
        SheetAction(icon: "envelope.badge", label: "Ungelesen") { label(["UNREAD"], []); leave() },
      ])
    }
    .safeAreaInset(edge: .bottom) {
      if let to = replyTo {
        MailReply(box: thread.box, thread: thread.id, to: to, text: $reply) { await load() }.readingWidth()
      }
    }
    .sensoryFeedback(.impact(weight: .medium), trigger: acting?.id)
    .sheet(item: $acting, onDismiss: { if let m = pendingOriginal { pendingOriginal = nil; html = m } }) { m in
      ActionSheet(title: m.is_me == 1 ? "Du" : m.sender, tiles: [
        SheetAction(icon: "doc.on.doc", label: "Text kopieren") { UIPasteboard.general.string = m.body_text ?? "" },
      ] + (m.has_html == 1 ? [SheetAction(icon: "doc.richtext", label: "Original") { pendingOriginal = m }] : []))
    }
    .sheet(item: $html) { m in
      NavigationStack {
        MailHTML(url: API.url("/api/mail/\(API.esc(thread.box))/html/\(API.esc(m.id))"))
          .ignoresSafeArea(edges: .bottom)
          .navigationTitle(m.sender).navigationBarTitleDisplayMode(.inline)
          .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Fertig") { html = nil } } }
      }
      .leavesForLinks()
    }
    .task {
      starred = thread.starred == 1
      await load()
      if (thread.unread ?? 0) > 0 { label([], ["UNREAD"]) }
    }
  }

  /// Back to the list; beside it (iPad) the place next to the list is empty again.
  private func leave() {
    if let pad, !pushed { pad.mail.clear() } else { dismiss() }
  }

  /// Reply to the last person who wrote (not Alex himself).
  private var replyTo: String? {
    (detail?.messages.last { $0.is_me != 1 } ?? detail?.messages.last).flatMap { $0.is_me == 1 ? firstAddr($0.to_addrs) : $0.from_addr }
  }
  private func firstAddr(_ s: String?) -> String? {
    s?.split(separator: ",").first.map { String($0).trimmingCharacters(in: .whitespaces) }
  }

  private func load() async {
    do {
      let d = try await API.get("/api/mail/\(API.esc(thread.box))/thread/\(API.esc(thread.id))", as: MailThreadDetail.self)
      detail = d
      if open.isEmpty, let last = d.messages.last { open = [last.id] }
      error = nil
    } catch { self.error = error.localizedDescription }
  }

  private func label(_ add: [String], _ remove: [String]) {
    Task { try? await API.post("/api/mail/\(API.esc(thread.box))/thread/\(API.esc(thread.id))/labels", ["add": add, "remove": remove]) }
  }
}

/// An attachment. On the iPad Jeff fetches it himself and it opens beside the mail: another browser is not paired.
private struct MailFile: View {
  let name: String
  let url: URL
  @Environment(\.padBrowser) private var pad
  @State private var file: URL?
  @State private var busy = false
  @State private var bad = false
  var body: some View {
    if pad == nil { Link(destination: url) { chip(name) } }
    else {
      Button {
        busy = true; bad = false
        Task { file = await MediaFile.fetch(url, name: name.replacingOccurrences(of: "/", with: "-")); bad = file == nil; busy = false }
      } label: { chip(bad ? "\(name) · nicht erreichbar" : name).opacity(busy ? 0.5 : 1) }
        .buttonStyle(.plain).disabled(busy).docPreview($file)
        .accessibilityValue(busy ? "Lädt" : "")
    }
  }
  private func chip(_ text: String) -> some View {
    Label(text, systemImage: "paperclip").font(T.meta).foregroundStyle(T.ink).lineLimit(1)
      .padding(.horizontal, T.padCtl).padding(.vertical, T.s2).background(T.field, in: Capsule())
  }
}

/// One mail: folded to sender and first line, open with the whole text (quoted history cut).
struct MessageCard: View {
  let message: MailMessage
  let open: Bool
  let box: String
  let toggle: () -> Void
  let original: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: T.gap) {
      Button(action: toggle) {
        HStack(alignment: .top, spacing: T.gap) {
          Avatar(url: nil, name: message.is_me == 1 ? "Du" : message.sender, size: 32)
          VStack(alignment: .leading, spacing: T.s05) {
            HStack {
              Text(message.is_me == 1 ? "Du" : message.sender).font(.body.weight(.semibold)).foregroundStyle(T.ink).lineLimit(1)
              Spacer()
              Text(shortTime(message.date)).font(T.micro).monospacedDigit().foregroundStyle(T.ink3)
            }
            if !open { Text(oneLine(clean(message.body_text ?? ""), 120)).font(T.meta).foregroundStyle(T.ink2).lineLimit(1) }
            else if let a = message.from_addr, message.is_me != 1 { Text(a).font(.system(size: 12)).foregroundStyle(T.ink3).lineLimit(1) }
          }
        }
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      if open {
        Text(linked(clean(message.body_text ?? ""))).font(T.body).foregroundStyle(T.ink).textSelection(.enabled)
          .fixedSize(horizontal: false, vertical: true)
        let files = (message.attachments ?? []).filter { $0.cid == nil && !($0.name ?? "").isEmpty }
        if !files.isEmpty {
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: T.gap) {
              ForEach(files, id: \.part) { f in
                MailFile(name: f.name ?? "Anhang", url: API.url("/api/mail/\(API.esc(box))/att/\(API.esc(message.id))/\(API.esc(f.part))?inline=1"))
              }
            }
          }
        }
        if message.has_html == 1 {
          Button("Original anzeigen", action: original).font(.system(size: 13, weight: .semibold)).foregroundStyle(T.ink2)
        }
      }
    }
    .padding(.horizontal, T.pad).padding(.vertical, T.s3)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(T.bubble, in: RoundedRectangle(cornerRadius: T.bubbleRadius, style: .continuous))
  }

  /// Links tappable; a long URL (tracking links) shows as "↗ domain".
  private func linked(_ s: String) -> AttributedString {
    var out = AttributedString()
    var cursor = s.startIndex
    let det = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)
    for m in det?.matches(in: s, range: NSRange(s.startIndex..., in: s)) ?? [] {
      guard let r = Range(m.range, in: s), let url = m.url else { continue }
      out += AttributedString(String(s[cursor..<r.lowerBound]))
      let raw = String(s[r])
      var link = AttributedString(raw.count > 40 ? "↗ " + (url.host()?.replacingOccurrences(of: "www.", with: "") ?? "Link") : raw)
      link.link = url
      link.underlineStyle = .single
      out += ChatKeep.on ? Links.hideTokens(link) : link
      cursor = r.upperBound
    }
    out += AttributedString(String(s[cursor...]))
    return out
  }

  /// Plain text without the quoted history below the first "Von:" / "On … wrote".
  private func clean(_ s: String) -> String {
    var t = s.replacingOccurrences(of: "\r\n", with: "\n")
    for cut in ["\n________________________________", "\nVon: ", "\nAm ", "\nOn ", "\n-----Original"] {
      if let r = t.range(of: cut), t.distance(from: t.startIndex, to: r.lowerBound) > 0 { t = String(t[..<r.lowerBound]) }
    }
    return t.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\n\n\n+", with: "\n\n", options: .regularExpression)
  }
}

/// The reply field: "Antworten an …". Goes out at once on Senden (no hold, no Rückgängig); if it fails,
/// the text comes back into the field with "Nicht gesendet – nochmal?".
struct MailReply: View {
  let box: String
  let thread: String
  let to: String
  @Binding var text: String
  let sent: () async -> Void
  @State private var sending: String?
  @State private var error: String?
  @State private var done = false
  @FocusState private var typing: Bool

  var body: some View {
    VStack(spacing: T.s15) {
      if let sending {
        Text("Sendet an \(to): „\(oneLine(sending, 24))“ …").font(T.meta).foregroundStyle(T.ink2).lineLimit(1)
          .padding(.horizontal, T.pad)
      }
      if done { Text("Gesendet.").font(T.meta).foregroundStyle(T.ink2) }
      if let error { Text(error).font(T.meta).foregroundStyle(T.red).padding(.horizontal, T.pad) }
      Composer(text: $text, place: "mail:\(box)/\(thread)", placeholder: "Antworten an \(to)", busy: sending != nil, focus: $typing) { start() }
    }
  }

  private func start() {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !t.isEmpty, sending == nil else { return }
    sending = t; text = ""; error = nil; done = false
    Task {
      do {
        try await API.post("/api/mail/\(API.esc(box))/send", ["to": to, "body": t, "reply": ["thread": thread, "quote": true] as [String: any Sendable]])
        sending = nil; done = true
        await sent()
      } catch {
        self.error = "Nicht gesendet – nochmal? (\(error.localizedDescription))"
        if text.isEmpty { text = t }
        sending = nil
      }
    }
  }
}

/// The mail as its sender designed it (server-sanitised HTML), in a web view that carries the device cookie. On the iPad it
/// shows that one document and nothing else: a tapped link goes where every link goes, without the cookie.
struct MailHTML: UIViewRepresentable {
  let url: URL
  func makeCoordinator() -> Gate { Gate(url) }
  func makeUIView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    let web = WKWebView(frame: .zero, configuration: config)
    if context.environment.padBrowser != nil { context.coordinator.guards(web) }
    let cookies = HTTPCookieStorage.shared.cookies(for: url) ?? []
    Task { @MainActor in
      for c in cookies { await config.websiteDataStore.httpCookieStore.setCookie(c) }
      web.load(URLRequest(url: url))
    }
    return web
  }
  func updateUIView(_ web: WKWebView, context: Context) { let e = context.environment; context.coordinator.open = { e.openURL($0) } }

  @MainActor final class Gate: NSObject, WKNavigationDelegate, WKUIDelegate, UIGestureRecognizerDelegate {
    private let url: URL
    var open: (URL) -> Void = { _ in }
    private var touched = Date.distantPast
    init(_ u: URL) { url = u }
    func guards(_ web: WKWebView) {
      web.navigationDelegate = self
      web.uiDelegate = self
      web.allowsLinkPreview = false
      let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
      tap.cancelsTouchesInView = false
      tap.delegate = self
      web.addGestureRecognizer(tap)
    }
    @objc func tapped() { touched = Date() }
    func gestureRecognizer(_: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer) -> Bool { true }
    private func follow(_ a: WKNavigationAction) {
      guard a.navigationType == .linkActivated, Date().timeIntervalSince(touched) < 2, let u = a.request.url else { return }
      touched = .distantPast
      open(u)
    }
    func webView(_: WKWebView, decidePolicyFor a: WKNavigationAction) async -> WKNavigationActionPolicy {
      guard a.targetFrame != nil else { follow(a); return .cancel }
      if a.targetFrame?.isMainFrame == false { return a.navigationType == .linkActivated ? .cancel : .allow }
      let u = a.request.url
      // The mail itself, and a jump inside it.
      if u == url || u?.absoluteString.hasPrefix(url.absoluteString + "#") == true { return .allow }
      follow(a)
      return .cancel
    }
    func webView(_: WKWebView, createWebViewWith _: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures _: WKWindowFeatures) -> WKWebView? { nil }
  }
}

/// Inside the Eingang a back button before the bubble; as a tab the app frame (head, capsule, plus). The bubble's
/// second line is the folder shown.
private struct MailFrame: ViewModifier {
  let embedded: Bool
  let folder: String
  @Environment(\.dismiss) private var dismiss
  @Environment(\.pad) private var pad
  func body(content: Content) -> some View {
    if embedded, pad {
      content.overviewHead { PadHeadRow(column: true) {} title: { PadHead(title: "Mail", sub: Text(folder)) } trail: {}.background { HeadGround() } }.buzzPage()
    } else if embedded { content.overviewHead { RootHeader(back: { dismiss() }, title: "Mail", sub: Text(folder)) }.buzzPage() }
    else { content.rootFrame { RootHeader(title: "Mail", sub: Text(folder)) } }
  }
}
