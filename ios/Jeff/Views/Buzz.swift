// Buzz on the phone: direct messages and channels with faces and unread counts; a channel reads like a
// chat (grouped by person, pictures inline, threads one tap away). What Alex writes goes out under his
// own key, after an 8-second hold he can undo. Jeff never posts here on its own.
import SwiftUI

struct BuzzView: View {
  @Environment(Store.self) private var store
  @State private var communities: [BuzzCommunity] = []
  @State private var error: String?
  @State private var loaded = false
  @State private var showOld = false

  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 24) {
          if let error { Text(error).font(T.meta).foregroundStyle(T.red) }
          if !loaded { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
          ForEach(communities) { c in
            let dms = c.channels.filter(\.dm)
            let rooms = c.channels.filter { !$0.dm }
            if communities.count > 1 { Text(c.label).font(T.title()).foregroundStyle(T.ink) }
            if !rooms.isEmpty { section("Kanäle", c, rooms) }
            if !dms.isEmpty {
              let cut = Date().timeIntervalSince1970 - 14 * 86400
              let recent = dms.filter { ($0.lastAt ?? 0) >= cut || ($0.unread ?? 0) > 0 }
              section("Direktnachrichten", c, showOld ? dms : recent)
              if !showOld && recent.count < dms.count {
                Button("Ältere anzeigen (\(dms.count - recent.count))") { withAnimation { showOld = true } }
                  .font(T.meta).foregroundStyle(T.ink2).padding(.leading, 4).padding(.top, -12)
              }
            }
          }
        }
        .padding(.horizontal, 16).padding(.bottom, 100)
      }
      .background(T.ground)
      .navigationTitle("Buzz")
      .navigationDestination(for: Pick.self) { ChannelView(pick: $0) }
      .navigationDestination(for: ThreadPick.self) { ThreadView(pick: $0) }
      .task { await load() }
      .refreshable { await load() }
      .onChange(of: store.buzzTick) { Task { await load() } }
    }
  }

  @ViewBuilder private func section(_ title: String, _ c: BuzzCommunity, _ chans: [BuzzCommunity.Channel]) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(title).font(.system(size: 13, weight: .semibold)).foregroundStyle(T.ink2).padding(.leading, 4)
      VStack(spacing: 0) {
        ForEach(Array(chans.enumerated()), id: \.element.id) { i, ch in
          NavigationLink(value: Pick(community: c.community, channel: ch)) { ChannelRow(channel: ch) }
            .buttonStyle(.plain)
          if i < chans.count - 1 { Divider().padding(.leading, 62) }
        }
      }
      .background(T.stage, in: RoundedRectangle(cornerRadius: 16))
    }
  }

  struct Pick: Hashable { let community: String; let channel: BuzzCommunity.Channel }
  struct ThreadPick: Hashable { let community: String; let channel: String; let root: BuzzMessage }

  private func load() async {
    do { communities = try await API.get("/api/buzz/channels"); error = nil } catch { self.error = error.localizedDescription }
    loaded = true
  }
}

struct ChannelRow: View {
  let channel: BuzzCommunity.Channel
  private var unread: Int { channel.unread ?? 0 }
  var body: some View {
    HStack(spacing: 12) {
      if channel.dm {
        Avatar(url: channel.picture, name: channel.label, size: 38)
      } else {
        Image(systemName: "number").font(.system(size: 15, weight: .semibold)).foregroundStyle(T.ink2)
          .frame(width: 38, height: 38).background(T.field, in: RoundedRectangle(cornerRadius: 10))
      }
      Text(channel.label).font(.system(size: 15, weight: unread > 0 ? .semibold : .regular)).foregroundStyle(T.ink).lineLimit(1)
      Spacer(minLength: 8)
      if let at = channel.lastAt { Text(shortTime(Date(timeIntervalSince1970: at))).font(T.micro).foregroundStyle(T.ink3) }
      if unread > 0 {
        Text(unread > 99 ? "99+" : "\(unread)").font(.system(size: 12, weight: .semibold)).monospacedDigit().foregroundStyle(T.stage)
          .padding(.horizontal, 7).frame(minWidth: 22, minHeight: 20).background(T.ink, in: Capsule())
      }
    }
    .padding(.horizontal, 12).padding(.vertical, 10)
    .contentShape(Rectangle())
  }
}

/// A face: the profile picture, else the initials on a colour from the name.
struct Avatar: View {
  let url: String?
  let name: String
  var size: CGFloat = 32
  var body: some View {
    let initials = name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
    let fallback = Circle().fill(Color(hex: T.palette[name.unicodeScalars.reduce(0) { $0 &+ Int($1.value) } % T.palette.count]).opacity(0.85))
      .overlay(Text(initials.isEmpty ? "?" : initials).font(.system(size: size * 0.38, weight: .semibold)).foregroundStyle(.white))
    Group {
      if let u = url?.hasPrefix("/") == true ? API.url(url!) : buzzMedia(url) {
        AsyncImage(url: u) { phase in
          if let img = phase.image { img.resizable().scaledToFill() } else { fallback }
        }
      } else { fallback }
    }
    .frame(width: size, height: size).clipShape(Circle())
    .accessibilityHidden(true)
  }
}

struct ChannelView: View {
  @Environment(Store.self) private var store
  let pick: BuzzView.Pick
  @State private var messages: [BuzzMessage] = []
  @State private var error: String?
  @State private var loaded = false

  var body: some View {
    MessageList(messages: messages, loaded: loaded, error: error, community: pick.community, channel: pick.channel.id, inThread: false)
      .navigationTitle(pick.channel.dm ? pick.channel.label : "#\(pick.channel.label)")
      .navigationBarTitleDisplayMode(.inline)
      .safeAreaInset(edge: .bottom) {
        BuzzComposer(community: pick.community, channel: pick.channel.id, root: nil, placeholder: pick.channel.dm ? "Nachricht an \(pick.channel.label)" : "Nachricht in #\(pick.channel.label)") { await load() }
      }
      .task { await load(); markRead() }
      .onChange(of: store.buzzTick) { Task { await load() } }
  }

  private func load() async {
    do {
      let d = try await API.get("/api/buzz/\(API.esc(pick.community))/channel/\(API.esc(pick.channel.id))?limit=150", as: BuzzChannelDetail.self)
      messages = d.messages.sorted { $0.at < $1.at }
      error = nil
    } catch { self.error = error.localizedDescription }
    loaded = true
  }

  private func markRead() {
    Task { try? await API.post("/api/buzz/\(API.esc(pick.community))/read", ["channel": pick.channel.id]) }
  }
}

struct ThreadView: View {
  @Environment(Store.self) private var store
  let pick: BuzzView.ThreadPick
  @State private var messages: [BuzzMessage] = []
  @State private var error: String?
  @State private var loaded = false

  var body: some View {
    MessageList(messages: messages.isEmpty ? [pick.root] : messages, loaded: loaded, error: error, community: pick.community, channel: pick.channel, inThread: true)
      .navigationTitle("Thread")
      .navigationBarTitleDisplayMode(.inline)
      .safeAreaInset(edge: .bottom) {
        BuzzComposer(community: pick.community, channel: pick.channel, root: pick.root.id, placeholder: "Im Thread antworten") { await load() }
      }
      .task {
        await load()
        Task { try? await API.post("/api/buzz/\(API.esc(pick.community))/read", ["root": pick.root.id]) }
      }
      .onChange(of: store.buzzTick) { Task { await load() } }
  }

  private func load() async {
    do {
      messages = try await API.get("/api/buzz/\(API.esc(pick.community))/thread/\(API.esc(pick.root.id))", as: BuzzThreadDetail.self).messages
      error = nil
    } catch { self.error = error.localizedDescription }
    loaded = true
  }
}

/// Messages as a chat: a day line between days, one header per person while they keep writing.
struct MessageList: View {
  let messages: [BuzzMessage]
  let loaded: Bool
  let error: String?
  let community: String
  let channel: String
  let inThread: Bool

  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          if !loaded { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
          if loaded && messages.isEmpty { Text("Noch keine Nachrichten.").font(T.ui).foregroundStyle(T.ink2).padding(.top, 40) }
          ForEach(Array(messages.enumerated()), id: \.element.id) { i, m in
            let prev = i > 0 ? messages[i - 1] : nil
            let newDay = prev.map { !Calendar.current.isDate($0.date, inSameDayAs: m.date) } ?? true
            let grouped = !newDay && prev?.pubkey == m.pubkey && m.at - (prev?.at ?? 0) < 300
            if newDay { DayLine(date: m.date) }
            MessageRow(message: m, header: !grouped, community: community, channel: channel, inThread: inThread)
              .padding(.top, grouped ? 2 : 12)
              .id(m.id)
          }
          if let error { Text(error).font(T.meta).foregroundStyle(T.red).padding(.top, 12) }
          Color.clear.frame(height: 1).id("end")
        }
        .padding(.horizontal, 16).padding(.bottom, 12)
      }
      .background(T.ground)
      .scrollDismissesKeyboard(.interactively)
      .defaultScrollAnchor(.bottom)
      .onChange(of: messages.count) { withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
    }
  }
}

struct DayLine: View {
  let date: Date
  var body: some View {
    let cal = Calendar.current
    let word = cal.isDateInToday(date) ? "Heute" : cal.isDateInYesterday(date) ? "Gestern" : date.formatted(.dateTime.weekday(.wide).day().month(.wide))
    HStack(spacing: 10) {
      Rectangle().fill(T.ink3.opacity(0.25)).frame(height: 0.5)
      Text(word).font(.system(size: 12, weight: .medium)).foregroundStyle(T.ink3).fixedSize()
      Rectangle().fill(T.ink3.opacity(0.25)).frame(height: 0.5)
    }
    .padding(.top, 20).padding(.bottom, 4)
  }
}

struct MessageRow: View {
  let message: BuzzMessage
  let header: Bool
  let community: String
  let channel: String
  let inThread: Bool
  @State private var expanded = false

  private static let mediaRE = try! NSRegularExpression(pattern: #"https?://\S+\.(?:png|jpe?g|gif|webp|heic)(?:\?\S*)?"#, options: .caseInsensitive)

  /// Pictures in the text become images; the rest stays text.
  private var parts: (text: String, images: [String]) {
    let t = message.text
    let ms = Self.mediaRE.matches(in: t, range: NSRange(t.startIndex..., in: t))
    let imgs = ms.compactMap { Range($0.range, in: t).map { String(t[$0]) } }
    var rest = t
    for u in imgs { rest = rest.replacingOccurrences(of: u, with: "") }
    return (rest.trimmingCharacters(in: .whitespacesAndNewlines), imgs)
  }

  var body: some View {
    let name = message.mine == true ? "Du" : (message.from ?? String(message.pubkey.prefix(8)))
    HStack(alignment: .top, spacing: 10) {
      if header && message.jeff == true {
        Image("JeffMark").resizable().scaledToFit().padding(6).frame(width: 34, height: 34).background(T.field, in: Circle())
      } else if header { Avatar(url: message.picture, name: message.from ?? "?", size: 34) } else { Color.clear.frame(width: 34, height: 1) }
      VStack(alignment: .leading, spacing: 4) {
        if header {
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(name).font(.system(size: 15, weight: .semibold)).foregroundStyle(T.ink)
            if message.bot == true || message.jeff == true {
              Text("Bot").font(.system(size: 10, weight: .semibold)).foregroundStyle(T.ink2)
                .padding(.horizontal, 5).padding(.vertical, 1).background(T.field, in: Capsule())
            }
            Text(message.date.formatted(Date.FormatStyle(locale: Locale(identifier: "de_DE")).hour(.twoDigits(amPM: .omitted)).minute())).font(T.micro).foregroundStyle(T.ink3)
          }
        }
        let p = parts
        if !p.text.isEmpty {
          let long = p.text.count > 700 || p.text.split(separator: "\n").count > 16
          MarkdownText(text: p.text).tint(T.ink)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxHeight: long && !expanded ? 300 : nil, alignment: .top)
            .clipped()
            .overlay(alignment: .bottom) {
              if long && !expanded { LinearGradient(colors: [T.ground.opacity(0), T.ground], startPoint: .top, endPoint: .bottom).frame(height: 48) }
            }
          if long {
            Button(expanded ? "Weniger anzeigen" : "Mehr anzeigen") { withAnimation(.snappy) { expanded.toggle() } }
              .font(.system(size: 13, weight: .semibold)).foregroundStyle(T.ink2)
          }
        }
        ForEach(p.images, id: \.self) { u in
          AsyncImage(url: buzzMedia(u)) { phase in
            if let img = phase.image { img.resizable().scaledToFit() } else { RoundedRectangle(cornerRadius: 12).fill(T.field).frame(height: 160) }
          }
          .frame(maxWidth: 260, maxHeight: 320, alignment: .leading)
          .clipShape(RoundedRectangle(cornerRadius: 12))
        }
        let reacts = (message.reactions ?? [:]).sorted { $0.value.count > $1.value.count }
        let replies = inThread ? 0 : (message.replies ?? 0)
        if !reacts.isEmpty || replies > 0 {
          HStack(spacing: 6) {
            if replies > 0 {
              NavigationLink(value: BuzzView.ThreadPick(community: community, channel: channel, root: message)) {
                HStack(spacing: 4) {
                  Image(systemName: "arrowshape.turn.up.left").font(.system(size: 10, weight: .semibold))
                  Text(replies == 1 ? "1 Antwort" : "\(replies) Antworten").font(.system(size: 12, weight: .semibold))
                }
                .foregroundStyle(T.ink)
                .padding(.horizontal, 9).padding(.vertical, 4)
                .background(T.stage, in: Capsule())
              }
              .buttonStyle(.plain)
            }
            ForEach(reacts, id: \.key) { emoji, who in
              Text("\(emoji) \(who.count)").font(.system(size: 12)).foregroundStyle(T.ink2)
                .padding(.horizontal, 8).padding(.vertical, 4).background(T.field, in: Capsule())
            }
          }
          .padding(.top, 2)
        }
      }
      Spacer(minLength: 0)
    }
    .contextMenu {
      Button { UIPasteboard.general.string = message.text } label: { Label("Text kopieren", systemImage: "doc.on.doc") }
      if !inThread {
        NavigationLink(value: BuzzView.ThreadPick(community: community, channel: channel, root: message)) {
          Label("Im Thread antworten", systemImage: "arrowshape.turn.up.left")
        }
      }
    }
  }

  private func inline(_ s: String) -> AttributedString {
    (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
  }
}

/// Writes as Alex. After "Senden" the text waits 8 seconds and can be taken back; then it goes out.
struct BuzzComposer: View {
  let community: String
  let channel: String
  let root: String?
  let placeholder: String
  let sent: () async -> Void
  @State private var text = ""
  @State private var holding: String?
  @State private var left = 8
  @State private var error: String?
  @State private var hold: Task<Void, Never>?
  @FocusState private var typing: Bool

  var body: some View {
    VStack(spacing: 6) {
      if let holding {
        HStack(spacing: 10) {
          Text("Geht in \(left) s raus: „\(oneLine(holding, 40))“").font(T.meta).foregroundStyle(T.ink2).lineLimit(1)
          Spacer()
          Button("Rückgängig") { hold?.cancel(); text = holding; self.holding = nil }
            .font(.system(size: 13, weight: .semibold)).foregroundStyle(T.ink)
        }
        .padding(.horizontal, 16).padding(.vertical, 8)
        .glassEffect(.regular, in: Capsule())
        .padding(.horizontal, 12)
      }
      if let error { Text(error).font(T.meta).foregroundStyle(T.red).padding(.horizontal, 16) }
      Composer(text: $text, placeholder: placeholder, busy: holding != nil, focus: $typing) { start() }
    }
  }

  private func start() {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !t.isEmpty else { return }
    holding = t; text = ""; left = 8; error = nil
    hold = Task {
      for i in stride(from: 8, to: 0, by: -1) {
        left = i
        try? await Task.sleep(nanoseconds: 1_000_000_000)
        if Task.isCancelled { return }
      }
      var body: [String: any Sendable] = ["channel": channel, "text": t]
      if let root { body["root"] = root }
      do {
        try await API.post("/api/buzz/\(API.esc(community))/send", body)
        holding = nil
        await sent()
      } catch {
        self.error = error.localizedDescription
        text = t; holding = nil
      }
    }
  }
}
