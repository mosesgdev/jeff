// A T3 Code session on the phone: the whole transcript, live. Alex's words as bubbles, Jeff's text as
// Markdown, the steps in between folded to one line ("12 Schritte") that opens on tap. An open question
// or approval is the blue card at the end (DESIGN.md: blue = Braucht dich).
import SwiftUI

struct T3SessionView: View {
  @Environment(Store.self) private var store
  let session: Session
  /// The session view's side questions (/btw, /branch from this composer); nil = none here.
  var host: BtwHost? = nil
  /// This view shows a side question (in its sheet): from its question on, Übernehmen / Verwerfen under answers.
  var btw: BtwActions? = nil
  @State private var feed: T3Feed
  @State private var text = ""
  @State private var busy = false
  @State private var error: String?
  /// The branch Alex has seen ("Ausblenden").
  @State private var seenBranch: String?
  /// Opens an Unter-Session from the pill.
  var open: ((String) -> Void)? = nil
  @FocusState private var typing: Bool

  init(session: Session, host: BtwHost? = nil, btw: BtwActions? = nil, open: ((String) -> Void)? = nil) {
    self.session = session
    self.open = open
    _seenBranch = State(initialValue: UserDefaults.standard.string(forKey: "branchSeen:\(session.id)"))
    self.host = host
    self.btw = btw
    _feed = State(initialValue: T3Feed(id: session.id))
  }

  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        VStack(alignment: .leading, spacing: T.gapCard) {
          header
          if !feed.loaded { ProgressView().frame(maxWidth: .infinity).padding(.top, T.s8) }
          TurnRows(rows: shownTurns, id: \.id) { i, t in
            if let me = t.me {
              if case .me(let it) = me { Bubble(text: btw != nil ? BtwFrame.question(it.text ?? "") : it.text ?? "") }
            } else {
              AgentCard(who: "T3", named: false) {
                ForEach(t.rest) { b in block(b, live: feed.working && i == shownTurns.count - 1 && b.id == t.rest.last?.id) }
              }
              if let btw {
                CopyAnswer(text: answerText(t.rest))
                if i == shownTurns.count - 1 && !feed.working {
                  BtwButtons(take: { btw.take(answerText(t.rest)) }, drop: btw.drop)
                }
              }
            }
          }
          if btw == nil && ShellMock.on { MarkdownText(text: ShellMock.text).environment(\.termSession, session.id) }
          if forkPending, let q = btw?.question, !q.isEmpty {
            Bubble(text: q)
          }
          // What Alex just sent, until T3 has it.
          ForEach(unstored) { l in Bubble(text: l.text)
          }
          if let q = feed.question { T3QuestionCard(item: q) { a in try await feed.respond(a) } }
          if let a = feed.approval { T3ApprovalCard(item: a) { allow in act { try await feed.approve(allow) } } }
          if let e = error ?? feed.error { Text(e).font(T.meta).foregroundStyle(T.red) }
          // The end after the newest answer: in view for 2 s = read (Core/ReadState.swift).
          ReadEnd().id("end")
        }
        .padProbe("page.text")
        .padding(.horizontal, T.padRowX).padding(.vertical, T.padRowY)
        .readingWidth()
      }
      .scrollDismissesKeyboard(.interactively)
      .modifier(StaysAtEnd(proxy: proxy))
      .keepsPlace(session.id, rows: feed.loaded ? shownTurns.count : 0, proxy: proxy)
      .onChange(of: feed.items.count) { if !ChatKeep.shared.returns(session.id) { withAnimation { proxy.scrollTo("end", anchor: .bottom) } } }
      .onChange(of: unstored.count) { was, now in if now > was { withAnimation { proxy.scrollTo("end", anchor: .bottom) } } }
      .onChange(of: feed.loaded) { if !ChatKeep.shared.returns(session.id) { proxy.scrollToEnd() } }
    }
    .chatFoot {
      PillStrip(input: pill, who: "T3", openSession: open, unqueue: { r in act { try await feed.unqueue(r) } }, branchSeen: {
        seenBranch = feed.checkout?.branch
        UserDefaults.standard.set(seenBranch, forKey: "branchSeen:\(session.id)")
      })
      Composer(text: $text, place: session.id, placeholder: feed.question != nil ? "Eigene Antwort" : btw != nil ? "Nebenfrage weiterführen" : "Nachricht an T3", busy: busy, focus: $typing, commands: host != nil ? SlashCommand.session : nil) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        if let host, host.handle(t, parent: session, store: store) { text = ""; return }
        if let q = feed.question {
          let key = q.prompts?.first?.key ?? q.questions?.first ?? "Antwort"
          act { try await feed.respond([key: t]); text = "" }
        } else {
          // Shown at once, until T3 has it; on failure the words come back into the composer.
          text = ""
          act { do { try await store.send(session, t) } catch { text = t; throw error } }
        }
      }
    }
    // Another branch in the checkout shows once a turn is over (T3's own note is older).
    .task(id: feed.working) { if btw == nil { await feed.readCheckout() } }
    .onChange(of: feed.loaded ? feed.userLines.count : -1, initial: true) { if feed.loaded { store.settle(session.id, feed.userLines) } }
    .onAppear { feed.start() }
    .onDisappear { feed.stop() }
    .onReceive(NotificationCenter.default.publisher(for: .jeffBtwTake)) { n in
      guard btw == nil, let a = n.object as? [String], a.count == 2, a[0] == session.id else { return }
      text = a[1] + text; typing = true
    }
  }

  /// In a side question's sheet: from its own question on (before it: the copied history).
  /// Never anything of the session it came from: until the side question's first turn is there, nothing (its
  /// question shows as a bubble).
  private var shownTurns: [(id: String, me: TurnSum.Row?, rest: [TurnSum.Row])] {
    guard let btw else { return turns }
    let all = turns
    let texts = all.map { t -> (me: Bool, text: String) in if case .me(let it)? = t.me { return (true, it.text ?? "") } else { return (false, "") } }
    guard let i = BtwFrame.start(texts, btw.question) else { return [] }
    return Array(all[i...])
  }
  /// What the pill above the composer tells: a waiting question or approval is its card, so the work rests meanwhile.
  private var pill: PillInput {
    if forkPending { return PillInput(turn: true) }
    var x = feed.pill(kids: btw == nil ? session.kids(in: store.sessions) : [], seenBranch: seenBranch)
    if feed.question != nil || feed.approval != nil { x.turn = false }
    // A long turn's own message is no longer among the loaded items: it runs since the session changed to "läuft".
    if x.turn, x.since == nil, session.state == .running { x.since = session.stateAt }
    return x
  }
  private var forkPending: Bool { btw != nil && shownTurns.isEmpty }

  /// What Alex just sent and T3 has not taken yet (Core/SentNow.swift).
  private var unstored: [ChatLine] {
    guard let list = store.sent[session.id], !list.isEmpty else { return [] }
    return zip(list, SentNow.twins(feed.userLines, list)).filter { !$0.stored && $1 == nil }.map(\.0.line)
  }

  /// T3's words in one answer (its text blocks), for the quote.
  private func answerText(_ rows: [TurnSum.Row]) -> String {
    rows.compactMap { r -> String? in if case .run(let a) = r { return a.words } else { return nil } }.joined(separator: "\n\n")
  }

  /// Alex's lines alone, everything T3 did until the next one as one card.
  private var turns: [(id: String, me: TurnSum.Row?, rest: [TurnSum.Row])] {
    var out: [(id: String, me: TurnSum.Row?, rest: [TurnSum.Row])] = []
    for b in feed.rows {
      if case .me = b { out.append((b.id, b, [])) }
      else if let last = out.last, last.me == nil { out[out.count - 1].rest.append(b) }
      else { out.append((b.id, nil, [b])) }
    }
    return out
  }

  @ViewBuilder private var header: some View {
    // T3's own repo line (branch, host). Its "No project" placeholder is English and says nothing: left out.
    let bits = [feed.info?.project?.name, feed.info?.branch, feed.info?.host].compactMap { $0 }
      .filter { !$0.isEmpty && $0.lowercased() != "no project" }
    if !bits.isEmpty {
      Text(bits.joined(separator: " · ")).font(T.meta).foregroundStyle(T.ink2).lineLimit(1)
        .frame(maxWidth: .infinity)
    }
  }

  @ViewBuilder private func block(_ b: TurnSum.Row, live: Bool) -> some View {
    switch b {
    case .me: EmptyView()
    case .run(let r): AgentRunView(run: r, live: live).environment(\.softTail, live).environment(\.mediaT3, session.id).environment(\.termSession, btw == nil ? session.id : nil)
      .environment(\.widgetSend, { [store, session] t in Task { try? await store.send(session, t) } })
      .environment(\.chatEpoch, feed.working ? 0 : feed.items.count)
    case .note(_, let t, let bad):
      Text(t).font(T.meta).foregroundStyle(bad ? T.red : T.ink2).frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  private func act(_ f: @escaping () async throws -> Void) {
    busy = true; error = nil
    Task {
      do { try await f() } catch { self.error = error.localizedDescription }
      busy = false
    }
  }
}

/// "mcp__t3-code__t3_background_wait" → "t3 background wait"; plain tool names stay.
func toolName(_ raw: String?) -> String {
  guard let raw, !raw.isEmpty else { return "Schritt" }
  var n = raw
  if n.hasPrefix("mcp__"), let r = n.range(of: "__", range: n.index(n.startIndex, offsetBy: 5)..<n.endIndex) { n = String(n[r.upperBound...]) }
  return n.replacingOccurrences(of: "_", with: " ")
}

/// Alex's message, right-aligned (the same bubble as Jeff's chat).
struct Bubble: View {
  let text: String
  var body: some View {
    HStack {
      Spacer(minLength: T.bubbleRoom)
      MeText(text: text)
    }
  }
}

/// A run of steps (tools, thoughts, subagents): the trace of the web chat (Turn.tsx, chat.css "trace"). Every
/// step is one row of the same shape, icon · name in words · what it worked on · status, closed by default;
/// several tools fold into "N Tools", a thought into "Nachgedacht" ("Denkt nach…" shimmering while it runs).
struct StepsGroup: View {
  let items: [T3Item]
  @State private var open = false

  private var tools: [T3Item] { items.filter { $0.kind != "thinking" } }

  var body: some View {
    if tools.count < 2 {
      VStack(alignment: .leading, spacing: T.s05) { ForEach(items) { StepRow(item: $0) } }
    } else {
      VStack(alignment: .leading, spacing: T.s05) {
        let thoughts = items.count - tools.count
        TraceRow(icon: "checklist", name: "\(tools.count) Tools" + (thoughts > 0 ? " · nachgedacht" : ""), state: tools.contains(where: \.running) ? .run : tools.contains(where: \.failed) ? .bad : .ok, canOpen: true, open: $open)
        if open {
          VStack(alignment: .leading, spacing: T.s05) { ForEach(items) { StepRow(item: $0) } }
            .padding(.leading, T.s3)
            .overlay(alignment: .leading) { Rectangle().fill(T.hair).frame(width: 1).padding(.leading, T.s3) }
        }
      }
    }
  }
}

enum TraceState { case run, ok, bad }

/// One trace row: a 24pt icon tile, the name, what it worked on (mono, cut), the status at the end, a chevron
/// when it opens. Grey throughout; red only for "Fehler", never blue.
struct TraceRow: View {
  let icon: String
  var name: String
  var shimmer = false
  var ctx: String? = nil
  var state: TraceState? = nil
  var canOpen = false
  /// The folded line of a finished turn may take a second line beside "Fehler".
  var lines = 1
  @Binding var open: Bool

  var body: some View {
    Button { if canOpen { withAnimation(.snappy(duration: 0.2)) { open.toggle() } } } label: {
      HStack(spacing: T.gap) {
        Image(systemName: icon).font(.system(size: 11)).foregroundStyle(state == .bad ? T.red : state == .run ? T.ink : T.ink3)
          .frame(width: 24, height: 24).background(T.field, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
        if shimmer { Shimmer(text: name, font: T.meta) } else { Text(name).font(T.meta).foregroundStyle(T.ink).lineLimit(lines).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: lines > 1) }
        if let ctx, !ctx.isEmpty { Text(ctx).font(.system(size: 11.5, design: .monospaced)).foregroundStyle(T.ink3).lineLimit(1) }
        Spacer(minLength: T.s1)
        switch state {
        case .bad: Text("Fehler").font(T.micro).foregroundStyle(T.red)
        // ✓ and the running spinner share one 14pt slot (web .rd-tr8-st); "läuft" is the spinner's label, so the
        // argument gets that width
        case .ok: Image(systemName: "checkmark").font(.system(size: 9, weight: .semibold)).foregroundStyle(T.ink4).frame(width: 14).accessibilityLabel("fertig")
        case .run: Spinner(size: 10, color: T.stRun).frame(width: 14).accessibilityLabel("läuft")
        case nil: EmptyView()
        }
        Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(T.ink4)
          .rotationEffect(.degrees(open ? 90 : 0)).opacity(canOpen ? 1 : 0)
      }
      .frame(minHeight: 30).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }
}

struct StepRow: View {
  let item: T3Item
  @State private var open = false

  private var name: String {
    switch item.kind {
    case "subagent": "Subagent"
    case "approval": item.status == "allowed" ? "Erlaubt" : item.status == "denied" ? "Abgelehnt" : "Freigabe beendet"
    default: toolName(item.name)
    }
  }
  /// JSON indented by two, other text as it is (capped).
  private func pretty(_ s: String?) -> String? {
    guard let s, !s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
    if let d = s.data(using: .utf8), let o = try? JSONSerialization.jsonObject(with: d), let p = try? JSONSerialization.data(withJSONObject: o, options: [.prettyPrinted, .withoutEscapingSlashes]), let t = String(data: p, encoding: .utf8) { return String(t.prefix(4000)) }
    return String(s.prefix(4000))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: T.s15) {
      if item.kind == "thinking" {
        TraceRow(icon: "brain", name: item.streaming == true ? "Denkt nach…" : "Nachgedacht", shimmer: item.streaming == true, canOpen: !(item.text ?? "").isEmpty, open: $open)
        if open { Text(item.text ?? "").font(T.meta).foregroundStyle(T.ink3).padding(.leading, T.s8).textSelection(.enabled) }
      } else {
        let input = pretty(item.input), out = pretty(item.output ?? item.result)
        TraceRow(icon: item.kind == "subagent" ? "arrow.triangle.branch" : item.kind == "approval" ? "checkmark.shield" : "wrench.and.screwdriver", name: name, ctx: oneLine(item.title ?? item.prompt ?? item.input, 120),
                 state: item.running ? .run : item.failed ? .bad : .ok, canOpen: input != nil || out != nil, open: $open)
        if open {
          VStack(alignment: .leading, spacing: T.gap) {
            if let input { detail("Eingabe", input) }
            if let out { detail("Ergebnis", out) }
          }
          .padding(.leading, T.s8)
        }
      }
    }
  }

  private func detail(_ label: String, _ text: String) -> some View {
    VStack(alignment: .leading, spacing: T.gapDense) {
      Text(label).font(T.micro).foregroundStyle(T.ink3)
      Text(text).font(.system(size: 11, design: .monospaced)).foregroundStyle(T.ink2)
        .padding(T.s2).frame(maxWidth: .infinity, alignment: .leading)
        .background(T.field, in: RoundedRectangle(cornerRadius: 8))
        .textSelection(.enabled)
    }
  }
}

/// T3 asks: each question with its choices; a tap answers (with several questions: once each has a pick), the
/// composer gives an own answer. After sending the picks stay marked until the card goes; a refusal shows
/// under the card in German and clears the picks, so a new tap sends again.
struct T3QuestionCard: View {
  let item: T3Item
  let answer: ([String: String]) async throws -> Void
  @State private var picked: [String: String] = [:]
  @State private var sending = false
  @State private var failure: String?

  private var prompts: [T3Prompt] {
    if let p = item.prompts, !p.isEmpty { return p }
    return (item.questions ?? []).map { T3Prompt(question: $0, header: nil, options: [], multi: nil) }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: T.gapCard) {
      Text("Frage").font(T.rowTitle).foregroundStyle(T.blue)
      ForEach(prompts, id: \.key) { p in
        VStack(alignment: .leading, spacing: T.gap) {
          Text(p.question).font(T.body).foregroundStyle(T.ink)
          ForEach(p.options, id: \.label) { o in
            Button {
              guard !sending else { return }
              failure = nil
              picked[p.key] = o.label
              if prompts.allSatisfy({ picked[$0.key] != nil }) { send() }
            } label: {
              VStack(alignment: .leading, spacing: T.s05) {
                Text(o.label).font(T.rowTitle).foregroundStyle(T.ink)
                if let d = o.description, !d.isEmpty { Text(d).font(T.meta).foregroundStyle(T.ink2) }
              }
              .padding(T.padCardC).frame(maxWidth: .infinity, alignment: .leading)
              .background(picked[p.key] == o.label ? T.bluebg : T.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
              .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(picked[p.key] == o.label ? T.blue : .clear, lineWidth: 1.5))
            }
            .buttonStyle(.plain)
          }
        }
      }
      if prompts.allSatisfy({ $0.options.isEmpty }) { Text("Antwort unten eingeben.").font(T.meta).foregroundStyle(T.ink2) }
      else if prompts.count > 1 && !sending && failure == nil && picked.count < prompts.count { Text("Beantworte jede Frage").font(T.meta).foregroundStyle(T.ink2) }
      if let failure { Text(failure).font(T.meta).foregroundStyle(T.red) }
    }
    .padding(T.padCard).frame(maxWidth: .infinity, alignment: .leading)
    .background(T.bluebg, in: RoundedRectangle(cornerRadius: T.bubbleRadius, style: .continuous))
  }

  private func send() {
    let answers = picked
    sending = true
    Task {
      do { try await answer(answers) } catch {
        failure = error.localizedDescription
        picked = [:]
      }
      sending = false
    }
  }
}

struct T3ApprovalCard: View {
  let item: T3Item
  let decide: (Bool) -> Void
  var body: some View {
    VStack(alignment: .leading, spacing: T.s3) {
      Text("Freigabe").font(T.rowTitle).foregroundStyle(T.blue)
      Text(item.prompt ?? "").font(.system(size: 13, design: .monospaced)).foregroundStyle(T.ink).lineLimit(12)
      if let r = item.reason, !r.isEmpty { Text(r).font(T.meta).foregroundStyle(T.ink2) }
      HStack {
        Button("Erlauben") { decide(true) }.buttonStyle(PillButtonStyle())
        Button("Ablehnen") { decide(false) }.buttonStyle(PillButtonStyle(primary: false))
      }
    }
    .padding(T.padCard).frame(maxWidth: .infinity, alignment: .leading)
    .background(T.bluebg, in: RoundedRectangle(cornerRadius: T.bubbleRadius, style: .continuous))
  }
}
