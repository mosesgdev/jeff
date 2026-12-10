// The Eingang on the phone: what waits on Alex, one card per item like the Mac (web/src/ui/eingang/Eingang.tsx).
import SwiftUI

struct EingangView: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @State private var path = NavigationPath()

  var body: some View {
    NavigationStack(path: $path) {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 14) {
          LargeTitle(text: "Eingang")
          Greeting()
          // One card per item, like the Mac's right column: the source's logo on top, the messages with faces
          // (or Jeff's/T3's answer) in the body, the actions at the foot; a long press offers the same actions.
          ForEach(store.eingang) { it in
            EinCard(item: it, open: { open(it) }, later: { Task { await store.mark(it, later: true) } }, done: { Task { await store.mark(it, later: false) } })
              .transition(.asymmetric(insertion: .opacity, removal: .opacity.combined(with: .offset(y: -12))))
          }
          if store.quiet > 0 {
            NavigationLink(value: MailFolderLink()) {
              PlainRow(title: store.quiet == 1 ? "Eine weitere ohne Handlungsbedarf" : "\(store.quiet) weitere ohne Handlungsbedarf") { RowSymbol(name: "arrow.right") }
            }
            .buttonStyle(.plain)
          }
        }
        .animation(.snappy(duration: 0.25), value: store.eingang.map(\.id))
        .padding(.horizontal, T.pad).padding(.bottom, 100)
      }
      .overlay(alignment: .bottom) { HeldToast() }
      .rootFrame()
      .navigationDestination(for: String.self) { SessionView(id: $0) }
      .navigationDestination(for: MailThread.self) { MailThreadView(thread: $0) }
      .navigationDestination(for: BuzzView.Pick.self) { ChannelView(pick: $0) }
      .navigationDestination(for: BuzzView.ThreadPick.self) { ThreadView(pick: $0) }
      .navigationDestination(for: MailFolderLink.self) { _ in MailView(embedded: true) }
      .refreshable { await store.refresh() }
    }
    .task {
      // Debug builds only: open one session the way an Eingang card does (to compare the ways in).
      #if DEBUG
      if let id = UserDefaults.standard.string(forKey: "JeffOpenSessionEingang"), !id.isEmpty { nav.tab = 1; path.append(id) }
      #endif
    }
  }

  struct MailFolderLink: Hashable {}

  private func open(_ it: EinItem) {
    if let s = it.inSession { path.append(s); return }
    switch it.open {
    case .session(let id): path.append(id)
    case .mail(let box, let thread):
      if let t = store.mail.first(where: { $0.box == box && $0.id == thread }) { path.append(t) }
      else {
        Task {
          if let d = try? await API.get("/api/mail/\(API.esc(box))/thread/\(API.esc(thread))", as: MailThreadDetail.self) { path.append(d.thread) }
        }
      }
    case .buzz(let c, let ch, let root):
      let chan = BuzzCommunity.Channel(id: ch, name: it.context.hasPrefix("#") ? String(it.context.dropFirst()) : it.person, dm: !it.context.hasPrefix("#"), picture: nil, unread: nil, lastAt: nil)
      if let root {
        Task {
          if let d = try? await API.get("/api/buzz/\(API.esc(c))/thread/\(API.esc(root))", as: BuzzThreadDetail.self), let r = d.messages.first {
            path.append(BuzzView.ThreadPick(community: c, channel: ch, root: r, label: chan.label))
          } else { path.append(BuzzView.Pick(community: c, channel: chan)) }
        }
      } else { path.append(BuzzView.Pick(community: c, channel: chan)) }
    case .none: break
    }
  }
}

/// The layer's colour (the Mac's LAYER_COL in Eingang.tsx), for the card's header tint.
func layerColor(_ logo: String) -> Color {
  let c = ["gmail": "#c0564f", "multica": "#6f62c4", "t3": "#444444", "buzz": "#9a7a45", "gcal": "#b0763d", "wa": "#3f9b6a", "jeff": "#56677f", "slack": "#6f4f8f"]
  return Color(hex: c[logo] ?? "#888888")
}

/// One Eingang item as a card (the Mac's Eingang card): header in the source's colour with its logo, title and
/// Bereich; then what it is about; then Antworten/Öffnen, Später and Erledigt.
struct EinCard: View {
  @Environment(Store.self) private var store
  let item: EinItem
  let open: () -> Void
  let later: () -> Void
  let done: () -> Void
  @State private var acting = false

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      header
      VStack(alignment: .leading, spacing: 12) {
        HStack(spacing: 6) {
          Text(item.context.isEmpty ? " " : item.context).font(T.meta).foregroundStyle(T.ink3).lineLimit(1)
          // The Bereich sits here on the phone (the Mac has room for it in the header).
          if let area = store.area(item.area) {
            HStack(spacing: 5) { Swatch(color: areaColor(area, in: store.config?.areas ?? [])); Text(area.label).lineLimit(1) }
              .font(T.micro).foregroundStyle(T.ink2)
              .padding(.horizontal, 8).padding(.vertical, 3)
              .background(T.chip, in: Capsule())
              .fixedSize()
          }
          Spacer(minLength: 8)
          Text(shortTime(Date(timeIntervalSince1970: item.since / 1000))).font(T.micro).foregroundStyle(T.ink3)
        }
        if item.inSession != nil {
          Label("Braucht dich in der Session", systemImage: "arrow.turn.down.right")
            .font(.system(size: 14, weight: .medium)).foregroundStyle(T.blue)
        }
        if let a = item.answer, !a.isEmpty {
          Clamp(lines: 160) { MarkdownText(text: a) }
        } else if !item.history.isEmpty {
          EinHistory(list: item.history)
        } else if !item.preview.isEmpty {
          Text(item.preview).font(T.body).foregroundStyle(T.ink).lineLimit(6)
        }
      }
      .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 4)
      footer
    }
    .background(T.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    .contentShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
    .onLongPressGesture(minimumDuration: 0.35) { acting = true }
    .accessibilityAction(named: "Aktionen") { acting = true }
    .sensoryFeedback(.impact(weight: .medium), trigger: acting)
    .sheet(isPresented: $acting) {
      ActionSheet(title: item.title, tiles: (mainLabel.map { [SheetAction(icon: "arrow.up.right", label: $0, run: open)] } ?? []) + [
        SheetAction(icon: "bell", label: "Später", run: later),
        SheetAction(icon: "checkmark", label: "Erledigt", run: done),
      ])
    }
  }

  private var header: some View {
    HStack(alignment: .center, spacing: 10) {
      SourceLogo(logo: item.logo)
      Text(item.title).font(.headline).foregroundStyle(T.ink).lineLimit(2)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    .padding(.horizontal, 14).padding(.top, 14).padding(.bottom, 2)
    .frame(minHeight: 48)
  }

  /// Answer where it lives (a reply composer is there), or just open it; WhatsApp and /ops have no page here yet.
  private var mainLabel: String? {
    if case .none = item.open, item.inSession == nil { return nil }
    if item.inSession != nil { return "Session öffnen" }
    switch item.logo {
    case "buzz", "gmail": return "Antworten"
    default: return item.session != nil ? "Antworten" : "Öffnen"
    }
  }

  private var footer: some View {
    HStack(spacing: 8) {
      if let l = mainLabel {
        Button(action: open) {
          Text(l)
        }
        .buttonStyle(PillButtonStyle())
      }
      Spacer(minLength: 0)
      IconAction(icon: "bell", label: "Später (morgen 8 Uhr)", run: later)
      IconAction(icon: "checkmark", label: "Erledigt", run: done)
    }
    .padding(.horizontal, 12).padding(.vertical, 12)
  }
}

private struct IconAction: View {
  let icon: String
  let label: String
  let run: () -> Void
  var body: some View {
    Button(action: run) {
      Image(systemName: icon).font(.system(size: 15, weight: .medium)).foregroundStyle(T.ink)
        .frame(width: 44, height: 36).background(T.chip, in: Capsule())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
  }
}

/// The messages on a card: earlier ones folded ("2 frühere Nachrichten"), the newest with face, name and time.
struct EinHistory: View {
  let list: [EinMsg]
  @State private var open = false
  var body: some View {
    let prev = list.dropLast()
    VStack(alignment: .leading, spacing: 12) {
      if !prev.isEmpty {
        Button { withAnimation(.snappy(duration: 0.2)) { open.toggle() } } label: {
          HStack(spacing: 5) {
            Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).rotationEffect(.degrees(open ? 90 : 0))
            Text(open ? "Weniger zeigen" : "\(prev.count) frühere \(prev.count == 1 ? "Nachricht" : "Nachrichten")")
          }
          .font(T.meta).foregroundStyle(T.ink3).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        if open { ForEach(prev) { EinMsgRow(m: $0) } }
      }
      if let last = list.last { EinMsgRow(m: last) }
    }
  }
}

struct EinMsgRow: View {
  @Environment(Store.self) private var store
  let m: EinMsg
  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      Avatar(url: m.mine ? "/api/user/avatar" : (m.picture ?? store.faces[m.author]), name: m.mine ? "Du" : m.author, size: 30)
      VStack(alignment: .leading, spacing: 3) {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
          Text(m.author).font(.subheadline.weight(.semibold)).foregroundStyle(T.ink).lineLimit(1)
          if m.bot {
            Text("Bot").font(.system(size: 10, weight: .semibold)).foregroundStyle(T.ink2)
              .padding(.horizontal, 5).padding(.vertical, 1).background(T.field, in: Capsule())
          }
          if m.at > 0 { Text(shortTime(Date(timeIntervalSince1970: m.at / 1000))).font(T.micro).foregroundStyle(T.ink3) }
        }
        Clamp(lines: 120) { MarkdownText(text: m.text) }
      }
      Spacer(minLength: 0)
    }
  }
}

/// Long text: cut with a soft fade at `lines` points high, "Mehr" opens it in place, "Weniger" closes it.
struct Clamp<Content: View>: View {
  let lines: CGFloat
  @ViewBuilder let content: Content
  @State private var open = false
  @State private var full: CGFloat = 0
  var body: some View {
    let long = full > lines + 24
    VStack(alignment: .leading, spacing: 6) {
      content
        .fixedSize(horizontal: false, vertical: true)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { full = $0 }
        .frame(maxHeight: long && !open ? lines : nil, alignment: .top)
        .clipped()
        .mask {
          if long && !open {
            LinearGradient(stops: [.init(color: .black, location: 0.6), .init(color: .black.opacity(0), location: 1)], startPoint: .top, endPoint: .bottom)
          } else { Rectangle() }
        }
      if long {
        Button(open ? "Weniger" : "Mehr") { withAnimation(.snappy(duration: 0.25)) { open.toggle() } }
          .font(.system(size: 13, weight: .semibold)).foregroundStyle(T.ink2).buttonStyle(.plain)
      }
    }
  }
}

/// "Erledigt" / "Morgen um 8 wieder da" with Rückgängig, 8 seconds.
struct HeldToast: View {
  @Environment(Store.self) private var store
  var body: some View {
    if let h = store.held {
      HStack(spacing: 12) {
        Image(systemName: "checkmark").font(.system(size: 13, weight: .semibold))
        Text(h.text).font(.system(size: 14, weight: .medium))
        Spacer(minLength: 8)
        Button("Rückgängig") { Task { await store.undoHeld() } }.font(.system(size: 14, weight: .semibold))
      }
      .foregroundStyle(T.onInk)
      .padding(.horizontal, 16).frame(height: 46)
      .background(T.ink, in: Capsule())
      .padding(.horizontal, 16).padding(.bottom, 12)
      .transition(.move(edge: .bottom).combined(with: .opacity))
      .id(h.t0)
    }
  }
}

/// The source's logo on a white tile, as on the Mac (logos.ts): Gmail, Buzz, WhatsApp, T3, Jeff.
struct SourceLogo: View {
  let logo: String
  var size: CGFloat = 26
  var body: some View {
    Group {
      if logo == "jeff" {
        Image("JeffFace").resizable().scaledToFit().environment(\.colorScheme, .light).padding(size * 0.06)
      } else if UIImage(named: "Logo-\(logo)") != nil {
        // On the white tile, always the light variant (the bee's dark one is white).
        Image("Logo-\(logo)").resizable().scaledToFit().padding(logo == "t3" ? 0 : size * 0.2).environment(\.colorScheme, .light)
      } else {
        Text(String(logo.prefix(1)).uppercased()).font(.system(size: size * 0.45, weight: .semibold)).foregroundStyle(T.ink3)
      }
    }
    .frame(width: size, height: size)
    .background(Color.white, in: RoundedRectangle(cornerRadius: size * 0.27, style: .continuous))
    .clipShape(RoundedRectangle(cornerRadius: size * 0.27, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: size * 0.27, style: .continuous).stroke(Color.black.opacity(0.1), lineWidth: 1))
    .accessibilityHidden(true)
  }
}

struct Greeting: View {
  @Environment(Store.self) private var store
  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      JeffAvatar(size: 44, mode: store.count > 0 ? .need : .idle).frame(width: 44, height: 44)
      VStack(alignment: .leading, spacing: 4) {
        Text(line).font(T.title()).foregroundStyle(T.ink)
        if let e = store.error { Text(e).font(T.meta).foregroundStyle(T.red) }
        else if !store.online { Text("Verbinde …").font(T.meta).foregroundStyle(T.ink3) }
      }
    }
    .padding(.vertical, 8)
  }
  var line: String {
    switch store.count {
    case 0: "Nichts wartet mehr auf dich."
    case 1: "Ein Ding wartet auf dich."
    default: "\(store.count) Dinge warten auf dich."
    }
  }
}

struct MailRow: View {
  @Environment(Store.self) private var store
  let thread: MailThread
  var body: some View {
    let area = store.area(thread.area)
    VStack(alignment: .leading, spacing: 3) {
      HStack {
        Text(thread.last_from).font(T.rowTitle).foregroundStyle(T.ink).lineLimit(1)
        Spacer()
        Text(shortTime(thread.date)).font(T.micro).foregroundStyle(T.ink3)
      }
      Text(thread.subject.isEmpty ? "(ohne Betreff)" : thread.subject).font(T.meta).foregroundStyle(T.ink).lineLimit(1)
      HStack(spacing: 6) {
        if let area { Swatch(color: areaColor(area, in: store.config?.areas ?? [])); Text(area.label) }
        Text("Gmail")
      }
      .font(T.meta).foregroundStyle(T.ink2)
    }
    .padding(.vertical, 2)
  }
}
