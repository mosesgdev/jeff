// The first tab: Jeff on top (the main agent, one tap to talk), the Bereiche beneath for quick access.
import QuickLook
import SwiftUI

struct HomeView: View {
  @Environment(Store.self) private var store
  @Environment(Chat.self) private var chat
  @Environment(GPTLive.self) private var live
  @State private var text = ""
  @State private var files: [Upload] = []
  @State private var path = NavigationPath()
  @State private var settings = false
  @FocusState private var typing: Bool

  var body: some View {
    NavigationStack(path: $path) {
      ScrollView {
        VStack(alignment: .leading, spacing: 32) {
          jeff
          bereiche
          zuletzt
        }
        .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 24)
      }
      .background(T.ground)
      .scrollDismissesKeyboard(.interactively)
      .safeAreaInset(edge: .bottom) {
        Composer(text: $text, placeholder: "Frag Jeff", busy: chat.sending, focus: $typing, files: $files, live: {
        typing = false
        Task { await live.start(context: "Jeffs Hauptsession") { t in try await chat.ask(t, store: store) } }
      }) {
          let t = text, f = files
          text = ""; files = []
          chat.open(nil)
          path.append(Dest.jeff)
          Task { await chat.send(t, files: f, store: store) }
        }
      }
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          Button { settings = true } label: { Image(systemName: "gearshape") }.accessibilityLabel("Einstellungen")
        }
      }
      .sheet(isPresented: $settings) { SettingsView() }
      .navigationDestination(for: Dest.self) { d in
        switch d {
        case .jeff: JeffChatView()
        case .area(let id): BereichView(areaId: id)
        }
      }
      .navigationDestination(for: String.self) { SessionView(id: $0) }
      .refreshable { await store.refresh() }
    }
    .onReceive(NotificationCenter.default.publisher(for: .jeffAsk)) { _ in path = NavigationPath(); typing = true }
  }

  enum Dest: Hashable { case jeff, area(String) }

  var jeffSession: Session? { chat.sessionId.flatMap { id in store.sessions.first { $0.id == id } } }
  var mode: JeffMode {
    if chat.sending || jeffSession?.state == .running { return .work }
    if store.count > 0 { return .need }
    return .idle
  }

  private var jeff: some View {
    NavigationLink(value: Dest.jeff) {
      VStack(spacing: 12) {
        JeffAvatar(size: 150, mode: mode).frame(width: 150, height: 150).allowsHitTesting(false)
        Text("Jeff").font(T.hero()).foregroundStyle(T.ink)
        status
      }
      .frame(maxWidth: .infinity)
      .padding(.top, 8)
    }
    .buttonStyle(.plain)
  }

  @ViewBuilder private var status: some View {
    if let e = store.error {
      Text(e).font(T.meta).foregroundStyle(T.red)
    } else if store.count > 0 {
      HStack(spacing: 6) {
        Circle().fill(T.blue).frame(width: 7, height: 7)
        Text(store.count == 1 ? "Ein Ding wartet auf dich." : "\(store.count) Dinge warten auf dich.")
      }
      .font(T.ui).foregroundStyle(T.blue)
    } else {
      Text("Nichts wartet auf dich.").font(T.ui).foregroundStyle(T.ink2)
    }
  }

  /// The last sessions you touched, so one you just started is always one tap away.
  var recent: [Session] { Array(store.sessions.filter { $0.archived != true }.sorted { $0.updatedAt > $1.updatedAt }.prefix(3)) }

  @ViewBuilder private var zuletzt: some View {
    if !recent.isEmpty {
      VStack(alignment: .leading, spacing: 8) {
        Text("Zuletzt").font(T.meta).foregroundStyle(T.ink2).padding(.leading, 12)
        VStack(spacing: 0) {
          ForEach(recent) { s in
            Button {
              if s.area == nil && !s.isT3 { chat.open(s.id); path.append(Dest.jeff) } else { path.append(s.id) }
            } label: { SessionRow(session: s, showArea: true, showPreview: false).padding(.horizontal, 12).padding(.vertical, 8).contentShape(Rectangle()) }
              .buttonStyle(.plain)
            if s.id != recent.last?.id { Divider().padding(.leading, 30) }
          }
        }
        .background(T.raise, in: RoundedRectangle(cornerRadius: 20))
      }
    }
  }

  private var bereiche: some View {
    VStack(spacing: 0) {
      ForEach(store.config?.areas ?? []) { a in
        NavigationLink(value: Dest.area(a.id)) { AreaRow(area: a) }
          .buttonStyle(.plain)
        if a.id != store.config?.areas.last?.id { Divider().padding(.leading, 52) }
      }
    }
    .background(T.raise, in: RoundedRectangle(cornerRadius: 20))
  }
}

struct AreaRow: View {
  @Environment(Store.self) private var store
  let area: Area
  var body: some View {
    let list = store.sessions.filter { $0.area == area.id && $0.archived != true }
    let need = list.filter(\.needsYou).count
    let running = list.filter { $0.state == .running }.count
    HStack(spacing: 12) {
      RoundedRectangle(cornerRadius: 8).fill(areaColor(area, in: store.config?.areas ?? []))
        .frame(width: 28, height: 28)
        .overlay(Text(String(area.label.prefix(1))).font(.system(size: 13, weight: .semibold)).foregroundStyle(.white))
      Text(area.label).font(T.rowTitle).foregroundStyle(T.ink)
      Spacer()
      if need > 0 {
        Text("\(need)").font(T.micro).foregroundStyle(.white).padding(.horizontal, 7).padding(.vertical, 2).background(T.blue, in: Capsule())
      } else if running > 0 {
        Spinner(label: "arbeitet")
      }
      Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(T.ink3)
    }
    .padding(.horizontal, 12).padding(.vertical, 12)
    .contentShape(Rectangle())
  }
}

/// The conversation with Jeff: a private Hermes session without a Bereich. "Neu" starts over; the clock
/// lists earlier ones.
struct JeffChatView: View {
  @Environment(Store.self) private var store
  @Environment(Chat.self) private var chat
  @Environment(GPTLive.self) private var live
  @State private var text = ""
  @State private var files: [Upload] = []
  @FocusState private var typing: Bool

  var session: Session? { chat.sessionId.flatMap { id in store.sessions.first { $0.id == id } } }
  var earlier: [Session] { store.sessions.filter { $0.area == nil && $0.harness == "hermes" && $0.archived != true }.sorted { $0.updatedAt > $1.updatedAt } }

  var body: some View {
    Transcript(lines: chat.lines, working: chat.sending || session?.state == .running, waiting: session?.state == .waiting ? session : nil, error: chat.error) {
      VStack(spacing: 12) {
        JeffAvatar(size: 120, mode: chat.sending ? .work : .idle).frame(width: 120, height: 120)
        Text("Was kann ich für dich tun?").font(T.title()).foregroundStyle(T.ink)
      }
      .frame(maxWidth: .infinity).padding(.top, 60)
    }
    .background(T.ground)
    .navigationTitle(session?.title ?? "Jeff")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      ToolbarItemGroup(placement: .topBarTrailing) {
        Menu {
          ForEach(earlier.prefix(25)) { s in Button(s.title) { chat.open(s.id) } }
        } label: { Image(systemName: "clock") }
          .accessibilityLabel("Frühere Gespräche")
        Button { chat.open(nil); typing = true } label: { Image(systemName: "square.and.pencil") }
          .accessibilityLabel("Neues Gespräch")
      }
    }
    .safeAreaInset(edge: .bottom) {
      Composer(text: $text, placeholder: "Frag Jeff", busy: chat.sending, focus: $typing, files: $files, live: {
        typing = false
        Task { await live.start(context: "Jeffs Hauptsession") { t in try await chat.ask(t, store: store) } }
      }) {
        let t = text, f = files
        text = ""; files = []
        Task { await chat.send(t, files: f, store: store) }
      }
    }
    .onChange(of: session?.stateAt) { Task { await chat.reload() } }
  }
}

/// One transcript shape for Jeff and every session: Alex's bubbles on the right, Jeff's prose on the stage.
struct Transcript<Empty: View>: View {
  let lines: [ChatLine]
  var working = false
  var waiting: Session?
  var error: String?
  @ViewBuilder var empty: () -> Empty

  /// Alex's lines one by one; Jeff's consecutive lines as one card.
  private var turns: [(id: String, me: ChatLine?, jeff: [ChatLine])] {
    var out: [(id: String, me: ChatLine?, jeff: [ChatLine])] = []
    for l in lines {
      if l.role == .me { out.append((l.id, l, [])) }
      else if let last = out.last, last.me == nil { out[out.count - 1].jeff.append(l) }
      else { out.append((l.id, nil, [l])) }
    }
    return out
  }

  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 14) {
          if lines.isEmpty && !working { empty() }
          ForEach(turns, id: \.id) { t in
            if let me = t.me { MyBubble(line: me) }
            else {
              AgentCard(who: "Jeff", working: working && t.id == turns.last?.id) {
                ForEach(t.jeff) { l in MarkdownText(text: l.text) }
              }
            }
          }
          if working && turns.last?.me != nil {
            AgentCard(who: "Jeff", working: true) { EmptyView() }
          }
          if let w = waiting { WaitingCard(session: w) }
          if let error { Text(error).font(T.meta).foregroundStyle(T.red) }
          Color.clear.frame(height: 1).id("end")
        }
        .padding(16)
      }
      .scrollDismissesKeyboard(.interactively)
      .onChange(of: lines.count) { withAnimation { proxy.scrollTo("end") } }
      .onAppear { proxy.scrollTo("end") }
    }
  }
}

/// Alex's message: dark bubble on the right, pictures and files above it. A tap on a picture or a stored
/// file loads it from mini1 and opens it in Quick Look (zoom, share, save).
struct MyBubble: View {
  let line: ChatLine
  @State private var preview: URL?

  private func open(_ path: String, name: String) {
    Task {
      guard let src = URL(string: path, relativeTo: Server.base)?.absoluteURL,
        let (tmp, res) = try? await API.uploads.download(from: src),
        ((res as? HTTPURLResponse)?.statusCode ?? 0) == 200 else { return }
      let dir = FileManager.default.temporaryDirectory.appendingPathComponent("anhang-\(UUID().uuidString)")
      try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      let dest = dir.appendingPathComponent(name.isEmpty ? "Anhang" : name)
      guard (try? FileManager.default.moveItem(at: tmp, to: dest)) != nil else { return }
      preview = dest
    }
  }

  var body: some View {
    HStack {
      Spacer(minLength: 56)
      VStack(alignment: .trailing, spacing: 6) {
        ForEach(Array(line.local.enumerated()), id: \.offset) { _, d in
          if let img = UIImage(data: d) { Image(uiImage: img).resizable().scaledToFit().frame(maxWidth: 220, maxHeight: 260).clipShape(RoundedRectangle(cornerRadius: 14)) }
        }
        ForEach(line.images, id: \.self) { path in
          AsyncImage(url: URL(string: path, relativeTo: Server.base)) { img in
            img.resizable().scaledToFit()
          } placeholder: { RoundedRectangle(cornerRadius: 14).fill(T.field).frame(width: 160, height: 120) }
          .frame(maxWidth: 220, maxHeight: 260).clipShape(RoundedRectangle(cornerRadius: 14))
          .contentShape(Rectangle())
          .onTapGesture { open(path, name: URL(string: path)?.lastPathComponent ?? "Bild") }
        }
        ForEach(line.files, id: \.self) { f in
          HStack(spacing: 6) {
            Image(systemName: "doc").font(.system(size: 12))
            Text(f.name).lineLimit(1).truncationMode(.middle)
            if let s = f.sizeLabel { Text(s).foregroundStyle(T.ink3).monospacedDigit() }
          }
          .font(T.meta).foregroundStyle(T.ink)
          .padding(.horizontal, 12).padding(.vertical, 8)
          .background(T.field, in: RoundedRectangle(cornerRadius: 12))
          .contentShape(Rectangle())
          .onTapGesture { if let u = f.url { open(u, name: f.name) } }
        }
        if !line.text.isEmpty { MeText(text: line.text) }
      }
    }
    .quickLookPreview($preview)
  }
}

/// The text part of Alex's bubble (also used by T3 sessions).
struct MeText: View {
  let text: String
  var body: some View {
    Text(text).font(T.body).foregroundStyle(T.stage).textSelection(.enabled)
      .padding(.horizontal, 14).padding(.vertical, 10)
      .background(T.ink, in: RoundedRectangle(cornerRadius: 18))
  }
}

/// Jeff's (or T3's) turn: a card on the stage with who is speaking on top.
struct AgentCard<Content: View>: View {
  let who: String
  var working = false
  @ViewBuilder var content: () -> Content
  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 8) {
        if who == "T3" {
          Image(systemName: "chevron.left.forwardslash.chevron.right").font(.system(size: 10, weight: .bold)).foregroundStyle(T.stage)
            .frame(width: 22, height: 22).background(T.ink, in: Circle())
        } else {
          Image("JeffMark").resizable().scaledToFit().padding(3).frame(width: 22, height: 22).background(T.field, in: Circle())
        }
        Text(who).font(.system(size: 13, weight: .semibold)).foregroundStyle(T.ink)
        if working { Spinner(label: "arbeitet") }
        Spacer(minLength: 0)
      }
      content()
    }
    .padding(14)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(T.stage, in: RoundedRectangle(cornerRadius: 16))
  }
}

/// A question or approval from a session, as a blue card (DESIGN.md: blue = Braucht dich).
struct WaitingCard: View {
  @Environment(Store.self) private var store
  let session: Session
  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(session.isApproval ? "Freigabe" : "Frage").font(T.rowTitle).foregroundStyle(T.blue)
      if let p = session.preview { Text(p).font(T.body).foregroundStyle(T.ink) }
      if session.isApproval && !session.isT3 {
        HStack {
          Button("Erlauben") { Task { try? await store.decide(session, allow: true) } }.buttonStyle(.borderedProminent)
          Button("Ablehnen") { Task { try? await store.decide(session, allow: false) } }.buttonStyle(.bordered)
        }
      } else if session.isApproval {
        Text("Diese Freigabe entscheidest du noch am Mac.").font(T.meta).foregroundStyle(T.ink2)
      }
    }
    .padding(16)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(T.bluebg, in: RoundedRectangle(cornerRadius: 12))
  }
}

extension Notification.Name { static let jeffAsk = Notification.Name("jeffAsk") }
