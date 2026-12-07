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
    if embedded { content.task { await load() } } else { NavigationStack { content.navigationDestination(for: MailThread.self) { MailThreadView(thread: $0) } } }
  }

  private var content: some View {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          Picker("Ordner", selection: $folder) {
            ForEach(Folder.allCases) { Text($0.label).tag($0) }
          }
          .pickerStyle(.segmented)
          .padding(.bottom, 14)
          if let error { Text(error).font(T.meta).foregroundStyle(T.red).padding(.bottom, 8) }
          VStack(spacing: 0) {
            ForEach(Array(shown.enumerated()), id: \.element.key) { i, t in
              NavigationLink(value: t) { MailListRow(thread: t, sent: folder == .sent) }.buttonStyle(.plain)
              if i < shown.count - 1 { Divider().padding(.leading, 60) }
            }
          }
          .background(T.stage, in: RoundedRectangle(cornerRadius: 16))
          if shown.isEmpty && !loading {
            Text(folder == .waiting ? "Keine Mail wartet auf dich." : "Hier ist nichts.").font(T.ui).foregroundStyle(T.ink2)
              .frame(maxWidth: .infinity).padding(.top, 40)
          }
          if loading { ProgressView().frame(maxWidth: .infinity).padding(.top, 20) }
          if (folder != .waiting || !query.isEmpty) && more && !threads.isEmpty && !loading {
            Button("Ältere laden") { Task { await load(append: true) } }
              .font(T.meta).foregroundStyle(T.ink2).frame(maxWidth: .infinity).padding(.top, 16)
          }
        }
        .padding(.horizontal, 16).padding(.bottom, 100)
      }
      .background(T.ground)
      .navigationTitle("Mail")
      .searchable(text: $query, prompt: "Mail durchsuchen")
      .onSubmit(of: .search) { Task { await load() } }
      .onChange(of: query) { if query.isEmpty { Task { await load() } } }
      .onChange(of: folder) { Task { await load() } }
      .refreshable { await store.refresh(); await load() }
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

struct MailListRow: View {
  @Environment(Store.self) private var store
  let thread: MailThread
  var sent = false
  private var unread: Bool { (thread.unread ?? 0) > 0 }
  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      Avatar(url: nil, name: thread.last_from, size: 36)
      VStack(alignment: .leading, spacing: 3) {
        HStack(spacing: 6) {
          if unread { Circle().fill(T.ink).frame(width: 7, height: 7) }
          Text(thread.last_from).font(.system(size: 15, weight: unread ? .semibold : .regular)).foregroundStyle(T.ink).lineLimit(1)
          if let n = thread.msg_count, n > 1 { Text("\(n)").font(T.micro).foregroundStyle(T.ink3) }
          Spacer(minLength: 6)
          if thread.has_attach == 1 { Image(systemName: "paperclip").font(.system(size: 11)).foregroundStyle(T.ink3) }
          if thread.starred == 1 { Image(systemName: "star.fill").font(.system(size: 11)).foregroundStyle(T.ink2) }
          Text(shortTime(thread.date)).font(T.micro).foregroundStyle(T.ink3)
        }
        Text(thread.subject.isEmpty ? "(ohne Betreff)" : thread.subject)
          .font(.system(size: 14, weight: unread ? .semibold : .regular)).foregroundStyle(T.ink).lineLimit(1)
        Text(thread.snippet).font(T.meta).foregroundStyle(T.ink2).lineLimit(2)
        if let area = store.area(thread.area) {
          HStack(spacing: 5) { Swatch(color: areaColor(area, in: store.config?.areas ?? [])); Text(area.label) }
            .font(.system(size: 12)).foregroundStyle(T.ink3).padding(.top, 1)
        }
      }
    }
    .padding(.horizontal, 12).padding(.vertical, 11)
    .contentShape(Rectangle())
  }
}

struct MailThreadView: View {
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  let thread: MailThread
  @State private var detail: MailThreadDetail?
  @State private var open: Set<String> = []
  @State private var error: String?
  @State private var html: MailMessage?
  @State private var starred = false
  @State private var reply = ""

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 12) {
        Text(thread.subject.isEmpty ? "(ohne Betreff)" : thread.subject).font(T.title()).foregroundStyle(T.ink)
          .padding(.bottom, 4)
        if let error { Text(error).font(T.meta).foregroundStyle(T.red) }
        if let s = detail?.jeff?.summary {
          AgentCard(who: "Jeff") {
            Text("Zusammenfassung").font(.system(size: 12, weight: .semibold)).foregroundStyle(T.ink3)
            MarkdownText(text: s.text)
          }
        }
        if detail == nil && error == nil { ProgressView().frame(maxWidth: .infinity).padding(.top, 30) }
        ForEach(detail?.messages ?? []) { m in
          MessageCard(message: m, open: open.contains(m.id), box: thread.box) {
            if open.contains(m.id) { open.remove(m.id) } else { open.insert(m.id) }
          } original: { html = m }
        }
        if let d = detail?.jeff?.draft {
          AgentCard(who: "Jeff") {
            Text("Antwortentwurf").font(.system(size: 12, weight: .semibold)).foregroundStyle(T.ink3)
            MarkdownText(text: d.text)
            Button("Entwurf übernehmen") { reply = d.text }
              .font(.system(size: 13, weight: .semibold)).foregroundStyle(T.ink)
              .padding(.horizontal, 12).padding(.vertical, 7).background(T.field, in: Capsule())
          }
        }
      }
      .padding(16).padding(.bottom, 20)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .background(T.ground)
    .scrollDismissesKeyboard(.interactively)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      ToolbarItemGroup(placement: .topBarTrailing) {
        Button { label(starred ? [] : ["STARRED"], starred ? ["STARRED"] : []); starred.toggle() } label: {
          Image(systemName: starred ? "star.fill" : "star")
        }
        .accessibilityLabel(starred ? "Markierung entfernen" : "Markieren")
        Menu {
          Button { label([], ["INBOX"]); dismiss() } label: { Label("Archivieren", systemImage: "archivebox") }
          Button { label(["UNREAD"], []); dismiss() } label: { Label("Als ungelesen markieren", systemImage: "envelope.badge") }
        } label: { Image(systemName: "ellipsis") }
          .accessibilityLabel("Mehr")
      }
    }
    .safeAreaInset(edge: .bottom) {
      if let to = replyTo {
        MailReply(box: thread.box, thread: thread.id, to: to, text: $reply) { await load() }
      }
    }
    .sheet(item: $html) { m in
      NavigationStack {
        MailHTML(url: API.url("/api/mail/\(API.esc(thread.box))/html/\(API.esc(m.id))"))
          .ignoresSafeArea(edges: .bottom)
          .navigationTitle(m.sender).navigationBarTitleDisplayMode(.inline)
          .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Fertig") { html = nil } } }
      }
    }
    .task {
      starred = thread.starred == 1
      await load()
      if (thread.unread ?? 0) > 0 { label([], ["UNREAD"]) }
    }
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

/// One mail: folded to sender and first line, open with the whole text (quoted history cut).
struct MessageCard: View {
  let message: MailMessage
  let open: Bool
  let box: String
  let toggle: () -> Void
  let original: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Button(action: toggle) {
        HStack(alignment: .top, spacing: 10) {
          Avatar(url: nil, name: message.is_me == 1 ? "Du" : message.sender, size: 32)
          VStack(alignment: .leading, spacing: 2) {
            HStack {
              Text(message.is_me == 1 ? "Du" : message.sender).font(.system(size: 15, weight: .semibold)).foregroundStyle(T.ink).lineLimit(1)
              Spacer()
              Text(shortTime(message.date)).font(T.micro).foregroundStyle(T.ink3)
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
            HStack(spacing: 8) {
              ForEach(files, id: \.part) { f in
                Link(destination: API.url("/api/mail/\(API.esc(box))/att/\(API.esc(message.id))/\(API.esc(f.part))?inline=1")) {
                  Label(f.name ?? "Anhang", systemImage: "paperclip").font(T.meta).foregroundStyle(T.ink).lineLimit(1)
                    .padding(.horizontal, 10).padding(.vertical, 7).background(T.field, in: Capsule())
                }
              }
            }
          }
        }
        if message.has_html == 1 {
          Button("Original anzeigen", action: original).font(.system(size: 13, weight: .semibold)).foregroundStyle(T.ink2)
        }
      }
    }
    .padding(14)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(T.stage, in: RoundedRectangle(cornerRadius: 16))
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
      out += link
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

/// The reply field: "Antworten an …", then 8 seconds to take it back before it goes out.
struct MailReply: View {
  let box: String
  let thread: String
  let to: String
  @Binding var text: String
  let sent: () async -> Void
  @State private var holding: String?
  @State private var left = 8
  @State private var error: String?
  @State private var done = false
  @State private var hold: Task<Void, Never>?
  @FocusState private var typing: Bool

  var body: some View {
    VStack(spacing: 6) {
      if let holding {
        HStack(spacing: 10) {
          Text("Geht in \(left) s an \(to): „\(oneLine(holding, 24))“").font(T.meta).foregroundStyle(T.ink2).lineLimit(1)
          Spacer()
          Button("Rückgängig") { hold?.cancel(); text = holding; self.holding = nil }
            .font(.system(size: 13, weight: .semibold)).foregroundStyle(T.ink)
        }
        .padding(.horizontal, 16).padding(.vertical, 8)
        .glassEffect(.regular, in: Capsule())
        .padding(.horizontal, 12)
      }
      if done { Text("Gesendet.").font(T.meta).foregroundStyle(T.ink2) }
      if let error { Text(error).font(T.meta).foregroundStyle(T.red).padding(.horizontal, 16) }
      Composer(text: $text, placeholder: "Antworten an \(to)", busy: holding != nil, focus: $typing) { start() }
    }
  }

  private func start() {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !t.isEmpty else { return }
    holding = t; text = ""; left = 8; error = nil; done = false
    hold = Task {
      for i in stride(from: 8, to: 0, by: -1) {
        left = i
        try? await Task.sleep(nanoseconds: 1_000_000_000)
        if Task.isCancelled { return }
      }
      do {
        try await API.post("/api/mail/\(API.esc(box))/send", ["to": to, "body": t, "reply": ["thread": thread, "quote": true] as [String: any Sendable]])
        holding = nil; done = true
        await sent()
      } catch {
        self.error = error.localizedDescription
        text = t; holding = nil
      }
    }
  }
}

/// The mail as its sender designed it (server-sanitised HTML), in a web view that carries the device cookie.
struct MailHTML: UIViewRepresentable {
  let url: URL
  func makeUIView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    let web = WKWebView(frame: .zero, configuration: config)
    let cookies = HTTPCookieStorage.shared.cookies(for: url) ?? []
    Task { @MainActor in
      for c in cookies { await config.websiteDataStore.httpCookieStore.setCookie(c) }
      web.load(URLRequest(url: url))
    }
    return web
  }
  func updateUIView(_ web: WKWebView, context: Context) {}
}
