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
        LazyVStack(alignment: .leading, spacing: 0) {
          LargeTitle(text: "Buzz")
          if let error { Text(error).font(T.meta).foregroundStyle(T.red) }
          if !loaded { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
          ForEach(communities) { c in
            let dms = c.channels.filter(\.dm)
            let rooms = c.channels.filter { !$0.dm }
            if communities.count > 1 { Text(c.label).font(T.title()).foregroundStyle(T.ink).padding(.top, 24) }
            SectionTitle(text: "Kanäle")
            if rooms.isEmpty { EmptyLine(text: "Noch keine Kanäle.") }
            ForEach(rooms) { ch in row(c, ch) }
            SectionTitle(text: "Direktnachrichten")
            let cut = Date().timeIntervalSince1970 - 14 * 86400
            let recent = dms.filter { ($0.lastAt ?? 0) >= cut || ($0.unread ?? 0) > 0 }
            if dms.isEmpty { EmptyLine(text: "Noch keine Chats.") }
            ForEach(showOld ? dms : recent) { ch in row(c, ch) }
            if !showOld && recent.count < dms.count {
              SeeAllRow(title: "Ältere anzeigen (\(dms.count - recent.count))") { withAnimation { showOld = true } }
            }
          }
        }
        .padding(.horizontal, T.pad).padding(.bottom, 32)
      }
      .buzzPage()
      .navigationDestination(for: Pick.self) { ChannelView(pick: $0) }
      .navigationDestination(for: ThreadPick.self) { ThreadView(pick: $0) }
      .task { await load() }
      .refreshable { await load() }
      .onChange(of: store.buzzTick) { Task { await load() } }
    }
  }

  private func row(_ c: BuzzCommunity, _ ch: BuzzCommunity.Channel) -> some View {
    NavigationLink(value: Pick(community: c.community, channel: ch)) { ChannelRow(channel: ch) }
      .buttonStyle(.plain)
  }

  struct Pick: Hashable { let community: String; let channel: BuzzCommunity.Channel }
  struct ThreadPick: Hashable {
    let community: String; let channel: String; let root: BuzzMessage
    /// The channel's or person's name for the thread's title pill.
    var label: String? = nil
  }

  private func load() async {
    do { communities = try await API.get("/api/buzz/channels"); error = nil } catch { self.error = error.localizedDescription }
    loaded = true
  }
}

/// A channel or person as an overview row: unread is semibold ink, read is quiet. No count badge.
struct ChannelRow: View {
  let channel: BuzzCommunity.Channel
  private var unread: Int { channel.unread ?? 0 }
  var body: some View {
    PlainRow(title: channel.label, strong: unread > 0) {
      if channel.dm { Avatar(url: channel.picture, name: channel.label, size: 22) }
      else { RowSymbol(name: "number") }
    }
    .accessibilityValue(unread > 0 ? "\(unread) ungelesen" : "")
  }
}

/// A face: the profile picture, else the initials on the surface colour. Round in lists, a squircle beside a message.
struct Avatar: View {
  let url: String?
  let name: String
  var size: CGFloat = 32
  var squircle = false
  var body: some View {
    let initials = name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
    let fallback = Rectangle().fill(T.surface)
      .overlay(Text(initials.isEmpty ? "?" : String(initials.prefix(size < 30 ? 1 : 2))).font(.system(size: size * 0.4, weight: .semibold)).foregroundStyle(T.ink))
    Group {
      if let u = url?.hasPrefix("/") == true ? API.url(url!) : buzzMedia(url) {
        AsyncImage(url: u) { phase in
          if let img = phase.image { img.resizable().scaledToFill() } else { fallback }
        }
      } else { fallback }
    }
    .frame(width: size, height: size)
    .clipShape(squircle ? AnyShape(RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)) : AnyShape(Circle()))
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
    MessageList(messages: messages, loaded: loaded, error: error, community: pick.community, channel: pick.channel.id, label: pick.channel.label, inThread: false)
      .safeAreaInset(edge: .top, spacing: 0) {
        ChatHeader(title: pick.channel.label, avatar: AnyView(face))
      }
      .safeAreaInset(edge: .bottom) {
        BuzzComposer(community: pick.community, channel: pick.channel.id, root: nil, placeholder: pick.channel.dm ? "Nachricht an \(pick.channel.label)" : "Nachricht in #\(pick.channel.label)") { await load() }
      }
      .buzzChat()
      .task { await load(); markRead() }
      .onChange(of: store.buzzTick) { Task { await load() } }
  }

  @ViewBuilder private var face: some View {
    if pick.channel.dm { Avatar(url: pick.channel.picture, name: pick.channel.label, size: T.headerAvatar) }
    else { GlyphAvatar(symbol: "number") }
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
    MessageList(messages: messages.isEmpty ? [pick.root] : messages, loaded: loaded, error: error, community: pick.community, channel: pick.channel, label: pick.label, inThread: true)
      .safeAreaInset(edge: .top, spacing: 0) {
        ChatHeader(title: "Thread", subtitle: pick.label ?? pick.root.from)
      }
      .safeAreaInset(edge: .bottom) {
        BuzzComposer(community: pick.community, channel: pick.channel, root: pick.root.id, placeholder: "Im Thread antworten …") { await load() }
      }
      .buzzChat()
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

/// Messages as a chat: a day line between days, the name over the first bubble of a run, the face beside its
/// last one. In a thread the root comes first, then "N Antworten" and a hairline. A long press opens the sheet.
struct MessageList: View {
  let messages: [BuzzMessage]
  let loaded: Bool
  let error: String?
  let community: String
  let channel: String
  var label: String? = nil
  let inThread: Bool
  @State private var thread: BuzzMessage?
  @State private var acting: BuzzMessage?

  private func joined(_ a: BuzzMessage?, _ b: BuzzMessage?) -> Bool {
    guard let a, let b else { return false }
    return Calendar.current.isDate(a.date, inSameDayAs: b.date) && a.pubkey == b.pubkey && abs(b.at - a.at) < 300
      && !(inThread && (a.id == messages.first?.id))
  }

  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          if !loaded { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
          if loaded && messages.isEmpty { Text("Noch keine Nachrichten.").font(T.ui).foregroundStyle(T.ink2).frame(maxWidth: .infinity).padding(.top, 40) }
          ForEach(Array(messages.enumerated()), id: \.element.id) { i, m in
            let prev = i > 0 ? messages[i - 1] : nil
            let next = i + 1 < messages.count ? messages[i + 1] : nil
            let newDay = prev.map { !Calendar.current.isDate($0.date, inSameDayAs: m.date) } ?? true
            let grouped = !newDay && joined(prev, m)
            if newDay { DayLine(date: m.date) }
            MessageRow(message: m, header: !grouped, face: !joined(m, next), inThread: inThread) { thread = m } act: { acting = m }
              .padding(.top, grouped ? 4 : 14)
              .id(m.id)
            if inThread && i == 0 { RepliesLine(count: messages.count - 1) }
          }
          if let error { Text(error).font(T.meta).foregroundStyle(T.red).padding(.top, 12) }
          Color.clear.frame(height: 1).id("end")
        }
        .padding(.horizontal, 12).padding(.bottom, 12)
      }
      .scrollDismissesKeyboard(.interactively)
      .defaultScrollAnchor(inThread ? .top : .bottom)
      .onChange(of: messages.count) { withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
    }
    .navigationDestination(item: $thread) { m in ThreadView(pick: BuzzView.ThreadPick(community: community, channel: channel, root: m, label: label)) }
    .sheet(item: $acting) { m in
      ActionSheet(tiles: tiles(m))
    }
    .sensoryFeedback(.impact(weight: .medium), trigger: acting)
  }

  /// Only what Jeff already offers on a message: answer in its thread, copy its text.
  private func tiles(_ m: BuzzMessage) -> [SheetAction] {
    var out: [SheetAction] = []
    if !inThread { out.append(SheetAction(icon: "arrowshape.turn.up.left", label: "Antworten") { thread = m }) }
    out.append(SheetAction(icon: "doc.on.doc", label: "Text kopieren") { UIPasteboard.general.string = m.text })
    return out
  }
}

struct MessageRow: View {
  let message: BuzzMessage
  /// First of a run: the name and time above the bubble.
  let header: Bool
  /// Last of a run: the face beside the bubble.
  let face: Bool
  let inThread: Bool
  let openThread: () -> Void
  let act: () -> Void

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

  private var mine: Bool { message.mine == true }
  private var time: String { message.date.formatted(Date.FormatStyle(locale: Locale(identifier: "de_DE")).hour(.twoDigits(amPM: .omitted)).minute()) }

  var body: some View {
    let name = message.from ?? String(message.pubkey.prefix(8))
    let reacts = (message.reactions ?? [:]).sorted { $0.value.count > $1.value.count }
    let replies = inThread ? 0 : (message.replies ?? 0)
    VStack(alignment: mine ? .trailing : .leading, spacing: 4) {
      // The face sits at the foot of the bubble; reactions and the thread hint hang below, under the bubble.
      HStack(alignment: .bottom, spacing: 8) {
        if mine { Spacer(minLength: 64) }
        else if face {
          if message.jeff == true { AgentFace(who: "Jeff") }
          else { Avatar(url: message.picture, name: message.from ?? "?", size: T.chatAvatar, squircle: true) }
        } else { Color.clear.frame(width: T.chatAvatar, height: 1) }
        VStack(alignment: mine ? .trailing : .leading, spacing: 4) {
          if header {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
              if !mine { Text(name) }
              if message.bot == true || message.jeff == true {
                Text("Bot").font(.caption2.weight(.semibold)).padding(.horizontal, 5).padding(.vertical, 1).background(T.chip, in: Capsule())
              }
              Text(time)
            }
            .font(T.meta).foregroundStyle(T.ink2).padding(.horizontal, 6)
          }
          bubble
            .contentShape(RoundedRectangle(cornerRadius: T.bubbleRadius))
            .onLongPressGesture(minimumDuration: 0.35, perform: act)
            .accessibilityAction(named: "Aktionen", act)
        }
        if !mine { Spacer(minLength: 24) }
      }
      if !reacts.isEmpty {
        HStack(spacing: 6) {
          ForEach(reacts, id: \.key) { emoji, who in
            Text("\(emoji) \(who.count)").font(T.meta).foregroundStyle(T.ink)
              .padding(.horizontal, 9).padding(.vertical, 5).background(T.surface, in: Capsule())
          }
        }
        .padding(.leading, mine ? 0 : T.chatAvatar + 8)
      }
      if replies > 0 { ThreadHint(count: replies, open: openThread).padding(.leading, mine ? 0 : T.chatAvatar + 8) }
    }
  }

  @ViewBuilder private var bubble: some View {
    let p = parts
    let content = VStack(alignment: .leading, spacing: 8) {
      if !p.text.isEmpty {
        Clamp(lines: 320) { MarkdownText(text: p.text).environment(\.markdownSelectable, false) }
      }
      ForEach(p.images, id: \.self) { u in
        AsyncImage(url: buzzMedia(u)) { phase in
          if let img = phase.image { img.resizable().scaledToFit() } else { RoundedRectangle(cornerRadius: 12).fill(T.chip).frame(height: 160) }
        }
        .frame(maxWidth: 260, maxHeight: 320, alignment: .leading)
        .clipShape(RoundedRectangle(cornerRadius: 12))
      }
    }
    if mine { MineBubble { content } } else { OtherBubble { content } }
  }
}

/// Writes as Alex. Goes out at once on Senden (no hold, no Rückgängig); if it fails, the text comes back
/// into the field with "Nicht gesendet – nochmal?".
struct BuzzComposer: View {
  let community: String
  let channel: String
  let root: String?
  let placeholder: String
  let sent: () async -> Void
  @State private var text = ""
  @State private var sending: String?
  @State private var error: String?
  @FocusState private var typing: Bool

  var body: some View {
    VStack(spacing: 6) {
      if let sending {
        Text("Sendet: „\(oneLine(sending, 40))“ …").font(T.meta).foregroundStyle(T.ink2).lineLimit(1)
          .padding(.horizontal, 16)
      }
      if let error { Text(error).font(T.meta).foregroundStyle(T.red).padding(.horizontal, 16) }
      Composer(text: $text, placeholder: placeholder, busy: sending != nil, focus: $typing) { start() }
    }
  }

  private func start() {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !t.isEmpty, sending == nil else { return }
    sending = t; text = ""; error = nil
    var body: [String: any Sendable] = ["channel": channel, "text": t]
    if let root { body["root"] = root }
    Task {
      do {
        try await API.post("/api/buzz/\(API.esc(community))/send", body)
        sending = nil
        await sent()
      } catch {
        self.error = "Nicht gesendet – nochmal? (\(error.localizedDescription))"
        if text.isEmpty { text = t }
        sending = nil
      }
    }
  }
}
