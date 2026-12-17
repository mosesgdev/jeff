// The panel: one input line, the screen's list (or Jeff's answer), a footer with the keys that work right now.
// Calm: no tabs, no dashboard; blue only for what waits for Alex; the status as icon + word in a fixed column on
// the right. Rules: DESIGN.md "Mac-Launcher".
import SwiftUI

struct LauncherView: View {
  @Bindable var launcher: Launcher
  @FocusState private var focused: Bool

  private var st: PanelState { launcher.st }
  private var jeff: JeffStore { launcher.jeff }

  var body: some View {
    VStack(spacing: 0) {
      card
      Spacer(minLength: 0)
    }
    .padding(.top, 20)
    .frame(width: PanelController.size.width, height: PanelController.size.height, alignment: .top)
    .onChange(of: launcher.focusToken) { focused = true }
    .onAppear { focused = true }
  }

  private var card: some View {
    VStack(spacing: 0) {
      header
      Rectangle().fill(M.hair).frame(height: 1)
      content
      footer
    }
    .frame(width: st.screen == .clipboard ? M.width + 60 : M.width)
    .background(M.card, in: RoundedRectangle(cornerRadius: M.cardRadius, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: M.cardRadius, style: .continuous).strokeBorder(M.hair, lineWidth: 1))
    .clipShape(RoundedRectangle(cornerRadius: M.cardRadius, style: .continuous))
    .shadow(color: .black.opacity(0.16), radius: 22, y: 10)
    .shadow(color: .black.opacity(0.06), radius: 2, y: 1)
  }

  // MARK: Header

  private var header: some View {
    HStack(spacing: 10) {
      mark.frame(width: 22, height: 22)
      if let back = backLabel {
        Text(back)
          .font(M.meta).foregroundStyle(M.muted)
          .padding(.horizontal, 7).frame(height: 22)
          .background(M.field, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
      }
      TextField(placeholder, text: Binding(get: { launcher.st.query }, set: { launcher.setQuery($0) }))
        .textFieldStyle(.plain)
        .font(M.input)
        .foregroundStyle(M.ink)
        .focused($focused)
        .accessibilityLabel(placeholder)
      if PanelLogic.tabAsks(st) {
        Hint(label: st.screen == .answer ? "Nachfragen" : "\(jeff.agent) fragen", key: "⇥")
          .transition(.opacity)
      }
    }
    .padding(.horizontal, M.inset)
    .frame(height: 54)
    .animation(.easeOut(duration: 0.12), value: PanelLogic.tabAsks(st))
  }

  @ViewBuilder private var mark: some View {
    switch st.screen {
    case .launcher, .answer: JeffStill(size: 22)
    case .reply: Image(systemName: "arrowshape.turn.up.left").font(.system(size: 15, weight: .medium)).foregroundStyle(M.blue)
    case .switcher: Image(systemName: "rectangle.on.rectangle").font(.system(size: 15, weight: .medium)).foregroundStyle(M.ink2)
    case .clipboard: Image(systemName: "list.clipboard").font(.system(size: 15, weight: .medium)).foregroundStyle(M.ink2)
    }
  }

  /// The screen's name when Esc goes back to another (Tinycast's breadcrumb, one step only).
  private var backLabel: String? {
    guard st.stack.count > 1 else { return nil }
    switch st.screen {
    case .answer: return nil
    case .reply: return "Antwort"
    case .switcher: return "Fenster"
    case .clipboard: return "Zwischenablage"
    case .launcher: return nil
    }
  }

  private var placeholder: String {
    switch st.screen {
    case .launcher: "Suchen oder \(jeff.agent) fragen"
    case .answer: "Nachfragen"
    case .reply: "Antwort an \(jeff.agent)"
    case .switcher: "Fenster suchen"
    case .clipboard: "Zwischenablage durchsuchen"
    }
  }

  // MARK: Content

  @ViewBuilder private var content: some View {
    switch st.screen {
    case .launcher: launcherList
    case .answer: AnswerView(launcher: launcher)
    case .reply(let id): ReplyContext(session: jeff.session(id), agent: jeff.agent)
    case .switcher: plainList(empty: "Keine Fenster.")
    case .clipboard: ClipboardScreen(launcher: launcher)
    }
  }

  private var launcherList: some View {
    let rows = launcher.rows
    let typed = !st.query.trimmingCharacters(in: .whitespaces).isEmpty
    let needCount = typed ? 0 : rows.prefix { if case .need = $0 { true } else { false } }.count
    return VStack(spacing: 0) {
      if rows.isEmpty {
        Empty(text: typed ? "Nichts gefunden. ↵ fragt \(jeff.agent)." : jeff.error ?? "Nichts wartet auf dich.")
      } else {
        RowList(launcher: launcher) { i, row in
          if !typed, i == 0, needCount > 0 { SectionLabel(text: "Braucht dich", count: needCount) }
          if !typed, i == needCount { SectionLabel(text: "Zuletzt") }
          if typed, i == 0 || rows[i - 1].groupWord != row.groupWord { SectionLabel(text: row.groupWord) }
        }
      }
      if !launcher.trusted, !launcher.hintDismissed, !typed {
        AccessHint(onDismiss: { launcher.dismissHint() })
      }
    }
  }

  private func plainList(empty: String) -> some View {
    Group {
      if launcher.rows.isEmpty { Empty(text: empty) } else { RowList(launcher: launcher) { _, _ in EmptyView() } }
    }
  }

  // MARK: Footer

  private var footer: some View {
    HStack(spacing: 14) {
      if let n = jeff.notice {
        Text(n).font(M.meta).foregroundStyle(M.ink2).lineLimit(1).transition(.opacity)
      } else if !jeff.online, st.screen == .launcher || st.screen == .answer {
        HStack(spacing: 6) {
          Circle().fill(M.ink3).frame(width: 6, height: 6)
          Text("Nicht mit Jeff verbunden").font(M.meta).foregroundStyle(M.muted)
        }
      }
      Spacer(minLength: 8)
      ForEach(hints, id: \.0) { h in Hint(label: h.0, key: h.1) }
    }
    .padding(.horizontal, M.inset)
    .frame(height: 38)
    .overlay(alignment: .top) { Rectangle().fill(M.hair).frame(height: 1) }
    .animation(.easeOut(duration: 0.15), value: jeff.notice)
  }

  private var hints: [(String, String)] {
    switch st.screen {
    case .launcher:
      if st.query.trimmingCharacters(in: .whitespaces).isEmpty {
        if case .need = launcher.selected { return [("Antworten", "⌘R"), ("Öffnen", "↵")] }
        return [("Öffnen", "↵"), ("Zwischenablage", "⌥⌘V")]
      }
      return launcher.rows.isEmpty ? [("\(jeff.agent) fragen", "↵")] : [("Öffnen", "↵")]
    case .answer: return [("In \(jeff.agent) öffnen", "⌘J"), ("Zurück", "esc")]
    case .reply: return [("Senden", "↵"), ("Zurück", "esc")]
    case .switcher: return [("Wechseln", "↵"), ("Weiter", "⇥")]
    case .clipboard:
      return launcher.trusted ? [("Anheften", "⌘P"), ("Kopieren", "⌘↵"), ("Einfügen", "↵")] : [("Anheften", "⌘P"), ("Kopieren", "↵")]
    }
  }
}

extension Row {
  /// The group a match belongs to (section label while typing).
  var groupWord: String {
    switch self {
    case .hit(let h):
      switch h.kind {
      case .app: "Apps"
      case .window: "Fenster"
      case .command: "Befehle"
      case .session: "Sessions"
      case .area: "Bereiche"
      }
    default: ""
    }
  }
}

// MARK: - List

/// The rows of the current screen, the selected one kept in sight. `header` draws section labels before a row
/// (they never take a selection index).
struct RowList<H: View>: View {
  let launcher: Launcher
  @ViewBuilder let header: (Int, Row) -> H
  @State private var height: CGFloat = 0

  var body: some View {
    let rows = launcher.rows
    let sel = min(launcher.st.sel, max(0, rows.count - 1))
    ScrollViewReader { proxy in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          ForEach(Array(rows.enumerated()), id: \.element.id) { i, row in
            header(i, row)
            RowView(row: row, on: i == sel, launcher: launcher)
              .id(row.id)
              .contentShape(Rectangle())
              .onTapGesture { launcher.click(i) }
              .onHover { if $0 { launcher.st.sel = i } }
          }
        }
        .padding(6)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
      }
      .scrollIndicators(.never)
      .frame(height: min(max(height, 44), M.listMax))
      .onChange(of: sel) { proxy.scrollTo(rows.indices.contains(sel) ? rows[sel].id : nil) }
    }
  }
}

struct SectionLabel: View {
  let text: String
  var count: Int? = nil
  var body: some View {
    HStack(spacing: 6) {
      Text(text).font(M.label).foregroundStyle(M.muted)
      if let count { Text("\(count)").font(M.mono).foregroundStyle(M.blue) }
    }
    .padding(.horizontal, 8)
    .padding(.top, 8)
    .padding(.bottom, 4)
  }
}

struct Empty: View {
  let text: String
  var body: some View {
    Text(text).font(M.body).foregroundStyle(M.muted)
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, M.inset).padding(.vertical, 16)
  }
}

/// One row: mark · title (+ quiet sub) · status column · time.
struct RowView: View {
  let row: Row
  let on: Bool
  let launcher: Launcher

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 10) {
        mark.frame(width: 18, height: 18)
        HStack(spacing: 6) {
          Text(title).font(M.title).foregroundStyle(M.ink).lineLimit(1).truncationMode(.tail).layoutPriority(1)
          if let sub { Text(sub).font(M.meta).foregroundStyle(M.muted).lineLimit(1).truncationMode(.tail) }
        }
        Spacer(minLength: 8)
        status.frame(width: M.statusColumn, alignment: .leading)
        Text(time).font(M.mono).foregroundStyle(M.muted).frame(width: M.timeColumn, alignment: .trailing)
      }
      .frame(height: isNeed ? M.needRow : M.row)
      if case .need(let s) = row, on { QuickAnswerBar(session: s, launcher: launcher) }
    }
    .padding(.leading, 8)
    .padding(.trailing, 10)
    .background(on ? M.sel : .clear, in: RoundedRectangle(cornerRadius: M.rowRadius, style: .continuous))
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(on ? .isSelected : [])
  }

  private var isNeed: Bool { if case .need = row { true } else { false } }

  @ViewBuilder private var mark: some View {
    switch row {
    case .need(let s), .recent(let s): SessionMark(session: s, jeff: launcher.jeff)
    case .hit(let h):
      switch h.target {
      case .app(let a, _): AppIcon(path: a.path)
      case .window(let w): AppIcon(path: launcher.running.first { $0.pid == w.pid }?.path)
      case .command(let c): Image(systemName: c.symbol).font(.system(size: 13, weight: .medium)).foregroundStyle(M.ink2)
      case .session(let s): SessionMark(session: s, jeff: launcher.jeff)
      case .area(let a): AreaSwatch(color: areaColor(a, in: launcher.jeff.config?.areas ?? []), size: 12)
      }
    case .running(let a, _): AppIcon(path: a.path)
    case .clip: EmptyView()
    }
  }

  private var title: String {
    switch row {
    case .need(let s), .recent(let s): HomeStatus.btwTitle(s).title
    case .hit(let h): h.title
    case .running(let a, let w): w.map { $0.title.isEmpty ? a.name : $0.title } ?? a.name
    case .clip(let c): c.text
    }
  }

  private var sub: String? {
    switch row {
    case .need(let s), .recent(let s): return launcher.jeff.area(s.area)?.label
    case .hit(let h):
      if case .session(let s) = h.target { return h.sub ?? launcher.jeff.area(s.area)?.label }
      if case .area = h.target { return nil }
      return h.sub
    case .running(let a, let w): return w.map { $0.title.isEmpty ? nil : a.name } ?? nil
    case .clip: return nil
    }
  }

  @ViewBuilder private var status: some View {
    switch row {
    case .need(let s), .recent(let s): StatusLabel(session: s, kind: HomeStatus.kind(s, kids: kids(s), now: launcher.now ?? HomeStatus.now()))
    case .hit(let h):
      switch h.target {
      case .session(let s): StatusLabel(session: s)
      case .app(_, let running): Quiet(text: running ? "Läuft" : "App", symbol: running ? "circle.fill" : nil)
      case .window(let w): Quiet(text: w.minimized ? "Minimiert" : "Fenster")
      case .command: Quiet(text: "Befehl")
      case .area: Quiet(text: "Bereich")
      }
    case .running(_, let w): Quiet(text: w?.minimized == true ? "Minimiert" : w == nil ? "App" : "Fenster")
    case .clip: EmptyView()
    }
  }

  private func kids(_ s: Session) -> [Session] { launcher.jeff.sessions.filter { $0.parent == s.id && $0.branch != true } }

  private var time: String {
    switch row {
    case .need(let s), .recent(let s): shortTime(Date(timeIntervalSince1970: HomeStatus.activeOf(s) / 1000))
    case .hit(let h): if case .session(let s) = h.target { shortTime(Date(timeIntervalSince1970: HomeStatus.activeOf(s) / 1000)) } else { "" }
    default: ""
    }
  }
}

/// A quiet word in the status column (apps, windows, commands): never blue.
struct Quiet: View {
  let text: String
  var symbol: String? = nil
  var body: some View {
    HStack(spacing: 5) {
      if let symbol { Image(systemName: symbol).font(.system(size: 5)).frame(width: 13) }
      Text(text)
    }
    .font(.system(size: 12, weight: .medium))
    .foregroundStyle(M.muted)
  }
}

/// A session's mark: its Bereich's swatch, Jeff's still for his own sessions, T3's logo for T3 Code.
struct SessionMark: View {
  let session: Session
  let jeff: JeffStore
  var body: some View {
    if let a = jeff.area(session.area) {
      AreaSwatch(color: areaColor(a, in: jeff.config?.areas ?? []), size: 12)
    } else if session.isT3 {
      Image(systemName: "chevron.left.forwardslash.chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(M.ink2)
    } else {
      JeffStill(size: 18)
    }
  }
}

// MARK: - Quick answer (web QuickAnswer.tsx)

/// On the selected "Braucht dich" row: what Jeff asks, and the answers right there.
struct QuickAnswerBar: View {
  let session: Session
  let launcher: Launcher

  var body: some View {
    let quick = Home.quick(session)
    VStack(alignment: .leading, spacing: 8) {
      if let q = question {
        Text(q).font(M.body).foregroundStyle(M.ink2).lineLimit(3).fixedSize(horizontal: false, vertical: true)
      }
      HStack(spacing: 8) {
        ForEach(Array(quick.enumerated()), id: \.offset) { i, q in
          QuickButton(label: label(q), key: "⌘\(i + 1)", primary: q == .allow) { launcher.perform(.quick(index: launcher.st.sel, option: i)) }
        }
        if !session.isApproval {
          QuickButton(label: "Antworten", key: "⌘R", primary: false) { launcher.perform(.startReply(index: launcher.st.sel)) }
        }
      }
    }
    .padding(.leading, 28)
    .padding(.bottom, 10)
  }

  private func label(_ q: Home.Quick) -> String {
    switch q {
    case .allow: "Erlauben"
    case .deny: "Ablehnen"
    case .option(let l, _): l
    }
  }

  private var question: String? {
    let t = session.ask?.question ?? session.preview ?? ""
    let clean = t.replacingOccurrences(of: #"^Freigabe:\s*"#, with: "", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
    return clean.isEmpty ? nil : clean
  }
}

struct QuickButton: View {
  let label: String
  let key: String
  let primary: Bool
  let action: () -> Void
  @State private var hover = false
  var body: some View {
    Button(action: action) {
      HStack(spacing: 6) {
        Text(label).font(.system(size: 12, weight: .medium)).lineLimit(1)
        Text(key).font(.system(size: 10, weight: .medium)).opacity(0.6)
      }
      .padding(.horizontal, 10)
      .frame(minWidth: 84, minHeight: M.control)
      .foregroundStyle(primary ? M.card : M.ink)
      .background(primary ? AnyShapeStyle(M.ink) : AnyShapeStyle(hover ? M.sel : M.field), in: RoundedRectangle(cornerRadius: 7, style: .continuous))
      .contentShape(Rectangle())
    }
    .buttonStyle(PressScale())
    .onHover { hover = $0 }
  }
}

/// Buttons give a little under the finger (scale 0.96), nothing else moves.
struct PressScale: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label.scaleEffect(configuration.isPressed ? 0.96 : 1).animation(.easeOut(duration: 0.1), value: configuration.isPressed)
  }
}

/// The reply screen: which session, and what it asks.
struct ReplyContext: View {
  let session: Session?
  let agent: String
  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if let s = session {
        Text(HomeStatus.btwTitle(s).title).font(M.title).foregroundStyle(M.ink).lineLimit(1)
        Text(s.ask?.question ?? s.preview ?? "\(agent) wartet auf deine Antwort.").font(M.body).foregroundStyle(M.ink2).lineLimit(6)
          .fixedSize(horizontal: false, vertical: true)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(M.inset)
  }
}

/// Bedienungshilfen: why, and one button to System Settings. Everything else works without.
struct AccessHint: View {
  var onDismiss: (() -> Void)? = nil
  var body: some View {
    HStack(alignment: .center, spacing: 10) {
      Image(systemName: "hand.raised").font(.system(size: 13, weight: .medium)).foregroundStyle(M.ink2).frame(width: 18)
      Text("Zum Einfügen und für einzelne Fenster braucht Jeff Launcher die Bedienungshilfen.")
        .font(M.meta).foregroundStyle(M.ink2).fixedSize(horizontal: false, vertical: true)
      Spacer(minLength: 8)
      Button("Erlauben …") {
        Access.prompt()
        Access.openSettings()
      }
      .buttonStyle(PressScale())
      .font(.system(size: 12, weight: .medium))
      .foregroundStyle(M.ink)
      .padding(.horizontal, 10).frame(height: M.control)
      .background(M.field, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
      if let onDismiss {
        Button(action: onDismiss) {
          Image(systemName: "xmark").font(.system(size: 10, weight: .semibold)).foregroundStyle(M.muted)
            .frame(width: 32, height: 32).contentShape(Rectangle())
        }
          .buttonStyle(PressScale())
          .accessibilityLabel("Hinweis ausblenden")
      }
    }
    .padding(.horizontal, M.inset)
    .padding(.vertical, 10)
    .overlay(alignment: .top) { Rectangle().fill(M.hair).frame(height: 1) }
  }
}
