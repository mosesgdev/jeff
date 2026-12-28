// The status pill (Core/StatusPill.swift; web: views/chat/StatusPill.tsx, DESIGN.md "Status-Pille"). It stands in a
// strip right above the composer that a session always keeps free, so it comes and goes without moving a line, and the
// chat ends above that strip (`chatFoot`), so the pill covers nothing in any scroll position. A tap opens the details in place, as a popover at the pill.
import SwiftUI

struct PillStrip: View {
  let input: PillInput
  /// The one the pill's words speak of ("Jeff", "T3"), for VoiceOver.
  var who = "Jeff"
  var openSession: ((String) -> Void)? = nil
  var unqueue: ((String) -> Void)? = nil
  var branchSeen: (() -> Void)? = nil
  @State private var open = false
  @Environment(\.accessibilityReduceMotion) private var still
  @Environment(\.pad) private var pad

  var body: some View {
    let states = StatusPill.states(input)
    HStack(spacing: 0) {
      if let lead = states.first {
        Button { open = true } label: { pill(lead, more: states.count - 1) }
          .buttonStyle(PillPress())
          .popover(isPresented: $open, attachmentAnchor: .rect(.bounds), arrowEdge: .bottom) {
            StatusDetails(states: states, openSession: openSession, unqueue: unqueue, branchSeen: branchSeen) { open = false }
              .presentationCompactAdaptation(.popover)
          }
          .transition(.opacity)
      }
      Spacer(minLength: 0)
    }
    .animation(.easeOut(duration: still ? 0 : 0.15), value: states.isEmpty)
    .frame(height: T.pillStrip, alignment: .top)
    .padding(.horizontal, pad ? T.padRowX : T.pad)
    // Nothing left to tell: the details go with their pill and do not come back open with the next state.
    .onChange(of: states.isEmpty) { if states.isEmpty { open = false } }
  }

  private func pill(_ s: PillState, more: Int) -> some View {
    HStack(spacing: T.gapIcon) {
      Image(systemName: icon(s)).font(.system(size: 12)).foregroundStyle(tone(s)).frame(width: 16)
      TimelineView(.periodic(from: .now, by: s.since == nil ? 60 : 1)) { ctx in
        let now = ctx.date.timeIntervalSince1970 * 1000
        HStack(spacing: T.gapIcon) {
          if case .work(let w, _, _) = s { Shimmer(text: w, font: T.meta).id(w) } else { Text(s.word(now: now)).font(T.meta).foregroundStyle(T.ink2).lineLimit(1) }
          if let since = s.since { Text(age(since, now)).font(T.micro).foregroundStyle(T.ink3).fixedSize() }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(who): \(s.word(now: now))" + (more > 0 ? ", und \(more) \(more == 1 ? "weiterer Zustand" : "weitere Zustände")" : ""))
      }
      if more > 0 { Text("+\(more)").font(T.micro).foregroundStyle(T.ink3).fixedSize().accessibilityHidden(true) }
      Image(systemName: "chevron.up").font(.system(size: 9, weight: .semibold)).foregroundStyle(T.ink4).accessibilityHidden(true)
    }
    .padding(.horizontal, T.padCtl)
    .frame(minHeight: T.pillHeight)
    .glassEffect(.regular.interactive(), in: Capsule())
    .contentShape(Rectangle().inset(by: -T.gap))
    .dynamicTypeSize(...DynamicTypeSize.xLarge)
    .accessibilityHint("Öffnet die Details")
  }

  private func icon(_ s: PillState) -> String {
    switch s {
    case .limit: "exclamationmark.triangle"
    case .need, .wait: "arrow.triangle.branch"
    case .work: "wrench.and.screwdriver"
    case .background: "gearshape"
    case .queue: "clock"
    case .branch: "info.circle"
    }
  }
  /// Colour only for a limit and for what needs Alex.
  private func tone(_ s: PillState) -> Color {
    switch s {
    case .limit: T.stFail
    case .need: T.stNeed
    default: T.ink3
    }
  }
}

extension View {
  /// A session's foot: the pill's strip and the composer. The transcript ends above it (web: .rd-dock): it fades out over
  /// `T.headFade` and is gone behind the pill and the composer, in every scroll position. The transcript's own end keeps
  /// more room than that fade, so at the end nothing is washed out. Before `.chatHead`, so the head stays outside the mask.
  func chatFoot<F: View>(@ViewBuilder _ foot: () -> F) -> some View {
    // The transcript's own frame ends where the foot begins, also with the keyboard up: only the top reaches past it.
    mask {
      VStack(spacing: 0) {
        Rectangle().ignoresSafeArea(edges: [.top, .horizontal])
        LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom).frame(height: T.headFade).ignoresSafeArea(edges: .horizontal)
      }
    }
    .safeAreaInset(edge: .bottom, spacing: 0) {
      VStack(spacing: 0) { foot() }
        .readingWidth()
        // What is no longer seen beside the pill is no longer tapped there either.
        .background { Color.clear.contentShape(Rectangle()).onTapGesture {}.accessibilityHidden(true) }
    }
  }
}

/// Who stands at a transcript's end stays there when the room above the foot changes: the keyboard comes, the composer
/// grows. Who scrolled up is left alone. `end` is the id of the transcript's last view.
struct StaysAtEnd: ViewModifier {
  private struct Place: Equatable { var room, rest, offset: CGFloat }
  let proxy: ScrollViewProxy
  @State private var atEnd = true
  func body(content: Content) -> some View {
    content.onScrollGeometryChange(for: Place.self) { g in
      Place(room: g.containerSize.height - g.contentInsets.bottom,
            rest: g.contentSize.height + g.contentInsets.bottom - g.containerSize.height - g.contentOffset.y, offset: g.contentOffset.y)
    } action: { was, now in
      if abs(now.room - was.room) > 0.5 { if atEnd { proxy.scrollTo("end", anchor: .bottom) } }
      else if now.rest <= 16 { atEnd = true }
      else if now.offset < was.offset - 0.5 { atEnd = false }
    }
  }
}

private func age(_ since: Double, _ now: Double) -> String { TurnSum.workDur((now - since) / 1000) }

/// Every state of the session, the most urgent first: what runs with title and time, what waits in the queue.
struct StatusDetails: View {
  let states: [PillState]
  var openSession: ((String) -> Void)?
  var unqueue: ((String) -> Void)?
  var branchSeen: (() -> Void)?
  let close: () -> Void

  var body: some View {
    TimelineView(.periodic(from: .now, by: 1)) { ctx in
      let now = ctx.date.timeIntervalSince1970 * 1000
      ScrollView {
        VStack(alignment: .leading, spacing: T.gapCard) {
          ForEach(Array(states.enumerated()), id: \.offset) { _, s in section(s, now) }
        }
        .padding(T.padCard).frame(maxWidth: .infinity, alignment: .leading)
      }
      .scrollBounceBehavior(.basedOnSize)
    }
    .frame(width: 320).frame(maxHeight: 380).fixedSize(horizontal: false, vertical: true)
  }

  private func section(_ s: PillState, _ now: Double) -> some View {
    VStack(alignment: .leading, spacing: T.gap) {
      Text(s.word(now: now)).font(T.meta.weight(.semibold)).foregroundStyle(T.ink)
      switch s {
      case .need(let t), .wait(let t, _): ForEach(t) { task($0, now) }
      case .queue(let ms):
        ForEach(ms) { q in
          row(q.text) {
            if let unqueue { Button("Zurückziehen") { unqueue(q.run) }.font(T.meta.weight(.medium)).buttonStyle(.plain).foregroundStyle(T.ink).padding(.vertical, T.gap).contentShape(Rectangle()) }
          }
        }
      case .background(let ws, _):
        ForEach(ws, id: \.id) { w in row(w.label, mono: true) { if let a = w.startedAt, a > 0 { time(a, now) } } }
        if ws.isEmpty { quiet("T3 meldet sich, sobald die Hintergrundarbeit fertig ist.") }
      case .work(_, let on, let since):
        if let on { quiet(on, mono: true) }
        quiet(since.map { "Seit \(StatusPill.clock($0, now: now))" } ?? "Beginn nicht bekannt.")
      case .limit(let l):
        if !l.text.isEmpty { quiet(l.text) }
        quiet(l.reset.map { $0 <= now } == true ? "Mit einer Nachricht geht es weiter." : "Die Session wartet. Nach dem Reset geht es mit einer Nachricht weiter.")
      case .branch(let b):
        quiet("\(b.from) → \(b.to)", mono: true)
        if let branchSeen { Button("Ausblenden") { close(); branchSeen() }.buttonStyle(PillButtonStyle(primary: false)) }
      }
    }
  }

  @ViewBuilder private func task(_ t: PillTask, _ now: Double) -> some View {
    let line = row(t.title) {
      if let n = t.need { Text(n).font(T.meta).foregroundStyle(T.stNeed).fixedSize() }
      if let s = t.since { time(s, now) }
    }
    if let id = t.session, let openSession {
      Button { close(); openSession(id) } label: { line.contentShape(Rectangle()) }.buttonStyle(.plain).accessibilityHint("Session öffnen")
    } else { line }
  }
  private func row(_ text: String, mono: Bool = false, @ViewBuilder end: () -> some View) -> some View {
    HStack(spacing: T.gap) {
      Text(oneLine(text, 200)).font(mono ? .footnote.monospaced() : T.ui).foregroundStyle(T.ink).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
      end()
    }
    .frame(minHeight: T.rowHeight - T.gap)
  }
  private func quiet(_ t: String, mono: Bool = false) -> some View {
    Text(t).font(mono ? .footnote.monospaced() : T.meta).foregroundStyle(T.ink2).lineLimit(6).fixedSize(horizontal: false, vertical: true)
  }
  private func time(_ since: Double, _ now: Double) -> some View { Text(age(since, now)).font(T.micro).foregroundStyle(T.ink3).fixedSize() }
}

/// The pill gives a little under the finger (web --press).
private struct PillPress: ButtonStyle {
  @Environment(\.accessibilityReduceMotion) private var still
  func makeBody(configuration: Configuration) -> some View {
    configuration.label.scaleEffect(configuration.isPressed && !still ? 0.96 : 1).animation(.easeOut(duration: 0.15), value: configuration.isPressed)
  }
}
