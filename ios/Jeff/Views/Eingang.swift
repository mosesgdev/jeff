// The Eingang on the phone: what waits on Alex, one card per item like the Mac (web/src/ui/eingang/Eingang.tsx).
import SwiftUI

struct EingangView: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @Environment(PadNav.self) private var pad: PadNav?
  @State private var path = NavigationPath()
  private var router = PushRouter.shared

  var body: some View {
    let list =
      ScrollViewReader { scroller in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: T.gapCard) {
          Greeting()
          // One card per item, like the Mac's right column: the source's logo on top, the messages with faces
          // (or Jeff's/T3's answer) in the body, the actions at the foot; a long press offers the same actions.
          ForEach(store.eingang) { it in
            EinCard(item: it, open: { open(it) }, later: { Task { await store.mark(it, later: true) } }, done: { Task { await store.mark(it, later: false) } })
              .transition(.asymmetric(insertion: .opacity, removal: .opacity.combined(with: .offset(y: -12))))
          }
          if store.quiet > 0 {
            RowLink(value: MailFolderLink(), key: "mail") {
              PlainRow(title: store.quiet == 1 ? "Eine weitere ohne Handlungsbedarf" : "\(store.quiet) weitere ohne Handlungsbedarf") { RowSymbol(name: "arrow.right") }
            }
            .buttonStyle(.plain)
          }
        }
        .animation(.snappy(duration: 0.25), value: store.eingang.map(\.id))
        .padding(.horizontal, T.pad).padding(.bottom, T.barRoomCards)
      }
      // Dragging the list puts the keyboard away; an open steer field then closes and keeps its text.
      .scrollDismissesKeyboard(.interactively)
      // Steuern open or Jeff done rewriting: the whole card with its field or comment stays in view above the
      // keyboard and the tab bar.
      .onChange(of: store.steerOpen) { _, id in
        guard let id else { return }
        Task { @MainActor in
          try? await Task.sleep(for: .milliseconds(650))
          withAnimation(.snappy(duration: 0.3)) { scroller.scrollTo(id, anchor: .bottom) }
        }
      }
      // A send and Jeff's rewrite: the card's end (the new comment and the buttons) stays in view.
      .onChange(of: store.steering) { old, now in
        guard let id = old.subtracting(now).first ?? now.subtracting(old).first else { return }
        Task { @MainActor in
          try? await Task.sleep(for: .milliseconds(450))
          withAnimation(.snappy(duration: 0.3)) { scroller.scrollTo(id, anchor: .bottom) }
        }
      }
      }
      .overlay(alignment: .bottom) { HeldToast() }
      .rootFrame { RootHeader(title: "Eingang", sub: countText(HomeStatus.parts(need: store.count, blocked: 0, run: 0, neu: 0))) }
      .navigationDestination(for: String.self) { SessionView(id: $0) }
      .navigationDestination(for: MailThread.self) { MailThreadView(thread: $0) }
      .navigationDestination(for: BuzzView.Pick.self) { ChannelView(pick: $0) }
      .navigationDestination(for: BuzzView.ThreadPick.self) { ThreadView(pick: $0) }
      .navigationDestination(for: MailFolderLink.self) { _ in MailView(embedded: true) }
      .refreshable { await store.refresh() }
    Group {
      if let pad { PadListPage(side: pad.eingang, empty: "Wähl links eine Karte", icon: "tray") { list } }
      else { NavigationStack(path: $path) { list } }
    }
    // A tapped notice about an Eingang item: open it as its card would (once the lists are there).
    .onChange(of: router.pending, initial: true) { _, t in openPending(t) }
    .onChange(of: store.eingang.map(\.id)) { openPending(router.pending) }
    .task {
      // Debug builds only: open one session the way an Eingang card does (to compare the ways in).
      #if DEBUG
      if let id = UserDefaults.standard.string(forKey: "JeffOpenSessionEingang"), !id.isEmpty { nav.tab = 1; go(id, "s:\(id)") }
      #endif
    }
  }

  struct MailFolderLink: Hashable {}

  /// Opens a card: on the iPhone over the list, in a wide iPad window beside it. `key` marks what is open there.
  private func go<V: Hashable>(_ v: V, _ key: String) {
    if let pad { pad.eingang.show(v, key: key) } else { path.append(v) }
  }

  private func openPending(_ t: PushTarget?) {
    guard case .item(let id) = t else { return }
    nav.tab = 1
    guard let it = store.eingang.first(where: { $0.id == id }) else {
      // Not (or no longer) in the list: the Eingang itself is the answer once the lists are loaded.
      if !store.sessions.isEmpty || !store.mail.isEmpty { router.pending = nil }
      return
    }
    router.pending = nil
    path = NavigationPath()
    open(it)
  }

  private func open(_ it: EinItem) {
    if let s = it.inSession { go(s, "s:\(s)"); return }
    switch it.open {
    case .session(let id): go(id, "s:\(id)")
    case .mail(let box, let thread):
      if let t = store.mail.first(where: { $0.box == box && $0.id == thread }) { go(t, t.key) }
      else {
        Task {
          if let d = try? await API.get("/api/mail/\(API.esc(box))/thread/\(API.esc(thread))", as: MailThreadDetail.self) { go(d.thread, d.thread.key) }
        }
      }
    case .buzz(let c, let ch, let root):
      let chan = BuzzCommunity.Channel(id: ch, name: it.context.hasPrefix("#") ? String(it.context.dropFirst()) : it.person, dm: !it.context.hasPrefix("#"), picture: nil, unread: nil, lastAt: nil)
      if let root {
        Task {
          if let d = try? await API.get("/api/buzz/\(API.esc(c))/thread/\(API.esc(root))", as: BuzzThreadDetail.self), let r = d.messages.first {
            go(BuzzView.ThreadPick(community: c, channel: ch, root: r, label: chan.label), "b:\(c)/\(ch)/\(r.id)")
          } else { go(BuzzView.Pick(community: c, channel: chan), "b:\(c)/\(ch)") }
        }
      } else { go(BuzzView.Pick(community: c, channel: chan), "b:\(c)/\(ch)") }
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

  private var mark: EinMark? {
    #if DEBUG
    if let d = store.demo[item.id] { return d }
    #endif
    return store.ein[item.id]
  }
  /// The card's draft, small HTML: edited on the Mac or rewritten by Jeff, else Jeff's reply draft from the source.
  private var draft: String? {
    if let t = mark?.text, !t.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return t }
    if let d = item.draft, !d.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return RichText.fromText(d) }
    #if DEBUG
    // Debug builds only: `JeffSteerDemo 1` (Store.steerDemo) shows a draft on the first card, on this device only.
    if Store.steerDemo, store.eingang.first?.id == item.id { return Store.demoDraft }
    #endif
    return nil
  }
  private var fx: Fx? { mark?.fx }
  /// Jeff works on it (from here or from the Mac); a busy flag minutes old is a leftover, not work.
  private var busy: Bool {
    if store.steering.contains(item.id) { return true }
    guard let fx, fx.busy else { return false }
    if let at = fx.msgs.last?.at, store.clock - at > Steer.staleBusy { return false }
    return true
  }
  /// The card waits for Alex's answer: Steuern is there, with or without a draft yet (it asks Jeff for one first).
  private var steerable: Bool { draft != nil || item.reply != nil }
  private var steering: Bool { store.steerOpen == item.id && steerable }
  /// Jeff writes the reply draft right now (the server says so, or this phone just asked).
  private var drafting: Bool {
    guard draft == nil, let r = item.reply else { return false }
    return r.state == "working" || store.drafting.contains(r.key)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      header
      VStack(alignment: .leading, spacing: T.s3) {
        // Jeff's last change to the draft heads the body, with undo.
        if let fx, let m = fx.msgs.last(where: { $0.chg != nil }), let i = m.chg {
          SteerChange(note: m.t, undone: fx.ch.indices.contains(i) && fx.ch[i].undone == true) {
            Task { await store.steerUndo(item, i) }
          }
        }
        HStack(spacing: T.gapIcon) {
          Text(item.context.isEmpty ? " " : item.context).font(T.meta).foregroundStyle(T.ink3).lineLimit(1)
          // The Bereich sits here on the phone (the Mac has room for it in the header).
          if let area = store.area(item.area) {
            HStack(spacing: T.gapIcon) { Swatch(color: areaColor(area, in: store.config?.areas ?? [])); Text(area.label).lineLimit(1) }
              .font(T.micro).foregroundStyle(T.ink2)
              .padding(.horizontal, T.padCtlSm).padding(.vertical, T.s1)
              .background(T.chip, in: Capsule())
              .fixedSize()
          }
          Spacer(minLength: T.gap)
          // A time never breaks (it broke as "15:4" / "7" at large type): the context line gives way first.
          Text(shortTime(Date(timeIntervalSince1970: item.since / 1000))).font(T.micro).monospacedDigit().foregroundStyle(T.ink3)
            .lineLimit(1).fixedSize()
        }
        if item.inSession != nil {
          Label("Braucht dich in der Session", systemImage: "arrow.turn.down.right")
            .font(.system(size: 14, weight: .medium)).foregroundStyle(T.blue)
        }
        if let o = item.waSend {
          WaSendBody(item: o)
        } else if let a = item.answer, !a.isEmpty {
          Clamp(lines: 160) { MarkdownText(text: a) }
        } else if !item.history.isEmpty {
          EinHistory(list: item.history)
        } else if !item.preview.isEmpty {
          Text(item.preview).font(T.body).foregroundStyle(T.ink).lineLimit(6)
        }
        if let draft { DraftBlock(html: draft) }
        else if drafting { DraftWorking() }
        else if let r = item.reply { DraftMissing(reply: r) { Task { await store.requestDraft(r.key) } } }
        if let fx {
          let comments = fx.msgs.filter { $0.chg == nil }
          if !comments.isEmpty {
            VStack(alignment: .leading, spacing: T.s3) {
              ForEach(Array(comments.enumerated()), id: \.offset) { _, m in SteerComment(m: m, now: store.clock) }
            }
          }
        }
        if busy { SteerWorking() }
      }
      .padding(.horizontal, T.pad).padding(.top, T.s3).padding(.bottom, T.s1)
      footer
    }
    .background(T.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    .contentShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
    .onLongPressGesture(minimumDuration: 0.35) { acting = true }
    .accessibilityAction(named: "Aktionen") { acting = true }
    .sensoryFeedback(.impact(weight: .medium), trigger: acting)
    .sheet(isPresented: $acting) {
      ActionSheet(title: item.title, tiles: (mainLabel.map { [SheetAction(icon: "arrow.up.right", label: $0, run: open)] } ?? [])
        + (steerable ? [SheetAction(icon: "square.and.pencil", label: "Steuern", run: openSteer)] : []) + [
        SheetAction(icon: "bell", label: "Später", run: later),
        SheetAction(icon: "checkmark", label: "Erledigt", run: done),
      ])
    }
  }

  private var header: some View {
    HStack(alignment: .center, spacing: T.gap) {
      SourceLogo(logo: item.logo)
      Text(item.title).font(.headline).foregroundStyle(T.ink).lineLimit(2)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    .padding(.horizontal, T.padCard).padding(.top, T.padCard).padding(.bottom, T.s05)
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

  private func openSteer() {
    // No draft yet: Jeff writes one first; the field opens at once and takes text, sending waits for the draft.
    if draft == nil, let r = item.reply, !drafting { Task { await store.requestDraft(r.key) } }
    withAnimation(.snappy(duration: 0.2)) { store.steerOpen = item.id }
  }

  @ViewBuilder private var footer: some View {
    if steering {
      SteerField(item: item, busy: busy, hasDraft: draft != nil)
        .padding(.horizontal, T.padCtl).padding(.vertical, T.s3)
        .transition(.opacity)
    } else {
      actions.transition(.opacity)
    }
  }

  private var actions: some View {
    HStack(spacing: T.gap) {
      if let o = item.waSend {
        Button("Senden") { store.decideWa(o, send: true) }.buttonStyle(PillButtonStyle())
        Button("Verwerfen") { store.decideWa(o, send: false) }.buttonStyle(PillButtonStyle(primary: false))
      } else if let l = mainLabel {
        Button(action: open) {
          Text(l)
        }
        .buttonStyle(PillButtonStyle())
      }
      Spacer(minLength: 0)
      if steerable { IconAction(icon: "square.and.pencil", label: "Steuern", run: openSteer) }
      IconAction(icon: "bell", label: "Später (morgen 8 Uhr)", run: later)
      IconAction(icon: "checkmark", label: "Erledigt", run: done)
    }
    .padding(.horizontal, T.padCtl).padding(.vertical, T.s3)
  }
}

/// An agent's WhatsApp send on its card: the text exactly as it goes out, the file below it, the agent's reason.
private struct WaSendBody: View {
  let item: WaOutItem
  var body: some View {
    VStack(alignment: .leading, spacing: T.gap) {
      if item.text.isEmpty { Text("Ohne Text.").font(T.body).foregroundStyle(T.ink3) }
      else { Text(item.text).font(T.body).foregroundStyle(T.ink).textSelection(.enabled) }
      if let f = item.file {
        HStack(spacing: T.gap) {
          Image(systemName: "doc").font(.system(size: 14, weight: .medium))
          Text(f.name).font(.system(size: 14, weight: .medium)).lineLimit(1).truncationMode(.middle)
          Spacer(minLength: T.gap)
          Text("\(["image": "Bild", "video": "Video"][f.kind] ?? "Dokument") · \(ByteCountFormatter.string(fromByteCount: Int64(f.size), countStyle: .file))")
            .font(T.micro).foregroundStyle(T.ink3).fixedSize()
        }
        .foregroundStyle(T.ink)
        .padding(.horizontal, T.padCtl).padding(.vertical, T.s3)
        .background(T.chip, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
      }
      if let r = item.reason, !r.isEmpty { Text(r).font(T.meta).foregroundStyle(T.ink3) }
      Text("Geht erst raus, wenn du auf Senden tippst (8 s Rückgängig).").font(T.micro).foregroundStyle(T.ink3)
    }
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
        .padding(.vertical, T.s1).contentShape(Rectangle()).padding(.vertical, -T.s1)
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
    VStack(alignment: .leading, spacing: T.s3) {
      if !prev.isEmpty {
        Button { withAnimation(.snappy(duration: 0.2)) { open.toggle() } } label: {
          HStack(spacing: T.gapIcon) {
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
    HStack(alignment: .top, spacing: T.gap) {
      Avatar(url: m.mine ? "/api/user/avatar" : (m.picture ?? store.faces[m.author]), name: m.mine ? "Du" : m.author, size: 30)
      VStack(alignment: .leading, spacing: T.s05) {
        HStack(alignment: .firstTextBaseline, spacing: T.gapIcon) {
          Text(m.author).font(.subheadline.weight(.semibold)).foregroundStyle(T.ink).lineLimit(1)
          if m.bot { MiniTag(text: "Bot") }
          if m.at > 0 { Text(shortTime(Date(timeIntervalSince1970: m.at / 1000))).font(T.micro).monospacedDigit().foregroundStyle(T.ink3).lineLimit(1).fixedSize() }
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
    VStack(alignment: .leading, spacing: T.s15) {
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
          .font(T.ui.weight(.semibold)).foregroundStyle(T.ink2).buttonStyle(.plain)
      }
    }
  }
}

/// "Erledigt" / "Morgen um 8 wieder da" with Rückgängig, 8 seconds.
struct HeldToast: View {
  @Environment(Store.self) private var store
  var body: some View {
    if let h = store.held {
      UndoToast(icon: "checkmark", text: h.text) { Task { await store.undoHeld() } }.id(h.t0)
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
        JeffFace(size: size * 0.9).environment(\.colorScheme, .light)
      } else if UIImage(named: "Logo-\(logo)") != nil {
        // On the white tile, always the light variant (the bee's dark one is white).
        Image("Logo-\(logo)").resizable().scaledToFit().frame(width: logo == "t3" ? size : size * 0.6, height: logo == "t3" ? size : size * 0.6).environment(\.colorScheme, .light)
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

/// Jeff's greeting over the cards, only where it says what the head's bubble does not: that nothing waits (the bubble
/// then has no numbers), the connection or an error. "N Dinge warten auf dich" is the bubble's "N brauchen dich".
struct Greeting: View {
  @Environment(Store.self) private var store
  var body: some View {
    if store.count == 0 || store.error != nil || !store.online {
      HStack(alignment: .top, spacing: T.gapBar) {
        JeffAvatar(size: 44, mode: store.count > 0 ? .need : .idle).frame(width: 44, height: 44)
        VStack(alignment: .leading, spacing: T.gapDense) {
          if store.count == 0 { Text(line).font(T.title()).foregroundStyle(T.ink) }
          if let e = store.error { Text(e).font(T.meta).foregroundStyle(T.red) }
          else if !store.online { Text("Verbinde …").font(T.meta).foregroundStyle(T.ink3) }
        }
      }
      .padding(.vertical, T.s2)
    }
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
    VStack(alignment: .leading, spacing: T.s05) {
      HStack {
        Text(thread.last_from).font(T.rowTitle).foregroundStyle(T.ink).lineLimit(1)
        Spacer()
        Text(shortTime(thread.date)).font(T.micro).monospacedDigit().foregroundStyle(T.ink3).lineLimit(1).fixedSize()
      }
      Text(thread.subject.isEmpty ? "(ohne Betreff)" : thread.subject).font(T.meta).foregroundStyle(T.ink).lineLimit(1)
      HStack(spacing: T.gapIcon) {
        if let area { Swatch(color: areaColor(area, in: store.config?.areas ?? [])); Text(area.label) }
        Text("Gmail")
      }
      .font(T.meta).foregroundStyle(T.ink2)
    }
    .padding(.vertical, T.s05)
  }
}

// MARK: - Steuern (Core/Steer.swift, DESIGN.md "Steuern")

/// The card's draft, formatted and read only (it is edited on the Mac; here Alex steers Jeff instead).
struct DraftBlock: View {
  let html: String
  var body: some View {
    VStack(alignment: .leading, spacing: T.s15) {
      Text("Entwurf").font(T.micro).foregroundStyle(T.ink3)
      Clamp(lines: 220) {
        Text(RichText.attributed(html)).font(T.draft).foregroundStyle(T.ink).tint(T.ink)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
    }
    .padding(T.padCardC)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(T.ground, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
  }
}

/// Jeff's line on top of the card after he changed the draft: his note and Rückgängig (or that it was undone).
struct SteerChange: View {
  let note: String
  let undone: Bool
  let undo: () -> Void
  var body: some View {
    HStack(alignment: .top, spacing: T.gap) {
      JeffFace(size: 20)
      Group {
        if undone {
          Text("Rückgängig gemacht").foregroundStyle(T.ink3)
        } else {
          Text(note).foregroundStyle(T.ink2).lineLimit(3)
        }
      }
      .font(T.meta)
      .frame(maxWidth: .infinity, alignment: .leading)
      if !undone {
        Button("Rückgängig", action: undo)
          .font(T.meta.weight(.semibold)).foregroundStyle(T.ink).buttonStyle(.plain)
      }
    }
  }
}

/// One comment under the draft: Alex's steer (with the @Jeff token) or Jeff's answer that changed nothing.
struct SteerComment: View {
  @Environment(Store.self) private var store
  let m: FMsg
  let now: Double
  var body: some View {
    let mine = m.r == "u"
    let time = Steer.when(m.at, now: max(now, m.at ?? 0))
    HStack(alignment: .top, spacing: T.gap) {
      if mine { Avatar(url: "/api/user/avatar", name: store.config?.user.name ?? "Du", size: 24) } else { JeffFace(size: 24) }
      VStack(alignment: .leading, spacing: T.s05) {
        HStack(alignment: .firstTextBaseline, spacing: T.gapDense) {
          Text(mine ? "Du" : "Jeff").font(.subheadline.weight(.semibold)).foregroundStyle(T.ink)
          if !time.isEmpty { Text("· \(time)").font(T.micro).foregroundStyle(T.ink3) }
        }
        if mine {
          Text("\(Text("@Jeff").fontWeight(.semibold).foregroundStyle(T.mention)) \(m.t)").font(T.draft).foregroundStyle(T.ink)
        } else if m.err == true {
          Text(m.t).font(T.draft).foregroundStyle(T.ink2)
        } else {
          MarkdownText(text: m.t)
        }
      }
      Spacer(minLength: 0)
    }
  }
}

/// While Jeff writes the card's reply draft: one quiet line where the draft will stand (his face, the shimmer).
struct DraftWorking: View {
  var body: some View {
    HStack(spacing: T.gap) {
      JeffAvatar(size: 22, mode: .work).frame(width: 22, height: 22)
      Shimmer(text: "Jeff entwirft eine Antwort …")
    }
    .padding(.top, T.s1)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Jeff entwirft eine Antwort")
  }
}

/// No draft and none coming (it failed, or the card was put away before): "Entwurf schreiben" asks Jeff now.
struct DraftMissing: View {
  let reply: DraftReply
  let write: () -> Void
  var body: some View {
    VStack(alignment: .leading, spacing: T.s15) {
      Button(action: write) {
        Label("Entwurf schreiben", systemImage: "square.and.pencil")
      }
      .buttonStyle(PillButtonStyle(primary: false))
      if reply.state == "failed", let e = reply.error, !e.isEmpty {
        Text("Ging nicht: \(e)").font(T.micro).foregroundStyle(T.ink3).fixedSize(horizontal: false, vertical: true)
      }
    }
    .padding(.top, T.s1)
  }
}

/// While Jeff rewrites: one quiet line in the card (the working line's face and shimmer, no spinner).
struct SteerWorking: View {
  var body: some View {
    HStack(spacing: T.gap) {
      JeffAvatar(size: 22, mode: .work).frame(width: 22, height: 22)
      Shimmer(text: "Jeff schreibt um …")
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Jeff schreibt um")
  }
}

/// The inline steer field in place of the card's actions: Alex's face, then a capsule with the "@Jeff" token,
/// the text and the send button. Closing (the keyboard put away) keeps the text in the Store until it is sent.
/// Backspace at the very start takes the token away as a whole: a zero-width space in front of the text stands
/// for the token, so the on-screen keyboard's backspace (which sends no key press) removes it too.
struct SteerField: View {
  @Environment(Store.self) private var store
  let item: EinItem
  let busy: Bool
  /// Until Jeff's draft is there, Alex can type but not send: a steer changes a draft.
  var hasDraft = true
  @State private var raw = ""
  @FocusState private var focus: Bool
  private static let mark = "\u{200B}"

  private var token: Bool { !store.steerUntoken.contains(item.id) }
  private var typed: String { raw.replacingOccurrences(of: Self.mark, with: "") }
  private var ready: Bool { !busy && hasDraft && !typed.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
  private var placeholder: String { hasDraft ? Steer.placeholder : "Jeff entwirft zuerst eine Antwort …" }

  var body: some View {
    HStack(alignment: .bottom, spacing: T.gap) {
      Avatar(url: "/api/user/avatar", name: store.config?.user.name ?? "Du", size: T.steerAvatar)
        .frame(height: T.steerHeight)
      HStack(alignment: .bottom, spacing: T.gapIcon) {
        HStack(alignment: .firstTextBaseline, spacing: T.gapIcon) {
          if token { Text("@Jeff").fontWeight(.semibold).foregroundStyle(T.mention) }
          ZStack(alignment: .topLeading) {
            if typed.isEmpty {
              Text(placeholder).foregroundStyle(T.ink3).lineLimit(1).allowsHitTesting(false)
            }
            TextField("", text: $raw, axis: .vertical)
              .lineLimit(1...6)
              .focused($focus)
              .foregroundStyle(T.ink)
              .accessibilityLabel(placeholder)
          }
        }
        .font(T.ui)
        .padding(.vertical, T.s2).frame(minHeight: T.steerHeight)
        Button(action: send) {
          Image(systemName: "arrow.up").font(.system(size: 14, weight: .semibold))
            .foregroundStyle(ready ? T.onInk : T.ink3)
            .frame(width: 30, height: 30)
            .background(ready ? T.ink : T.chip, in: Circle())
            .padding(T.s2).contentShape(Rectangle()).padding(-T.s2)
        }
        .buttonStyle(.plain)
        .disabled(!ready)
        .frame(height: T.steerHeight)
        .accessibilityLabel("An Jeff senden")
      }
      .padding(.leading, T.padCtl).padding(.trailing, T.s15)
      .frame(minHeight: T.steerHeight)
      .background(T.surface, in: RoundedRectangle(cornerRadius: T.steerHeight / 2, style: .continuous))
      .overlay(RoundedRectangle(cornerRadius: T.steerHeight / 2, style: .continuous).strokeBorder(T.hair, lineWidth: 1))
    }
    .onAppear {
      raw = (token ? Self.mark : "") + (store.steerText[item.id] ?? "")
      Task { @MainActor in focus = true }
    }
    .onChange(of: raw) { _, new in
      if token && !new.hasPrefix(Self.mark) {
        // Typed in front of the token: keep the token in front. Otherwise backspace took it away.
        if new.contains(Self.mark) { raw = Self.mark + new.replacingOccurrences(of: Self.mark, with: ""); return }
        store.steerUntoken.insert(item.id)
      }
      store.steerText[item.id] = new.replacingOccurrences(of: Self.mark, with: "")
    }
    .onChange(of: focus) { _, now in
      // The keyboard went away (a drag on the list, a tap elsewhere): close, the text stays for later.
      if !now, store.steerOpen == item.id { withAnimation(.snappy(duration: 0.2)) { store.steerOpen = nil } }
    }
  }

  private func send() {
    guard ready else { return }
    let t = typed
    Task { await store.steer(item, t) }
  }
}
