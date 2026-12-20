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
  @State private var sent: [ChatLine] = []
  @FocusState private var typing: Bool

  init(session: Session, host: BtwHost? = nil, btw: BtwActions? = nil) {
    self.session = session
    self.host = host
    self.btw = btw
    _feed = State(initialValue: T3Feed(id: session.id))
  }

  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 16) {
          header
          if !feed.loaded { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
          ForEach(Array(shownTurns.enumerated()), id: \.element.id) { i, t in
            if let me = t.me {
              if btw != nil, case .me(let it) = me { Bubble(text: BtwFrame.question(it.text ?? "")) } else { block(me) }
            } else {
              AgentCard(who: "T3", named: false) {
                ForEach(t.rest) { b in block(b) }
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
            WorkingLine(who: "T3", status: nil)
          }
          // What Alex just sent, until T3 has it.
          ForEach(sent.filter { l in !feed.items.contains { $0.kind == "user" && ($0.text ?? "") == l.text } }) { l in
            Bubble(text: l.text)
          }
          // The working line (DESIGN.md "Working line"): the running step, or "Fasse zusammen" while T3 writes.
          if feed.working && feed.question == nil && feed.approval == nil {
            WorkingLine(who: "T3", status: feed.runningTool?.name ?? (feed.blocks.last.map { if case .text = $0 { return "schreibt" } else { return nil } } ?? nil))
              .transition(.opacity)
          }
          if let q = feed.question { T3QuestionCard(item: q) { a in try await feed.respond(a) } }
          if let a = feed.approval { T3ApprovalCard(item: a) { allow in act { try await feed.approve(allow) } } }
          if let e = error ?? feed.error { Text(e).font(T.meta).foregroundStyle(T.red) }
          Color.clear.frame(height: 1).id("end")
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
      }
      .scrollDismissesKeyboard(.interactively)
      .onChange(of: feed.items.count) { withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
      .onChange(of: feed.loaded) { proxy.scrollTo("end", anchor: .bottom) }
    }
    .safeAreaInset(edge: .bottom) {
      Composer(text: $text, placeholder: feed.question != nil ? "Eigene Antwort" : btw != nil ? "Nebenfrage weiterführen" : "Nachricht an T3", busy: busy, focus: $typing, commands: host != nil ? SlashCommand.session : nil) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        if let host, host.handle(t, parent: session, store: store) { text = ""; return }
        if let q = feed.question {
          let key = q.prompts?.first?.key ?? q.questions?.first ?? "Antwort"
          act { try await feed.respond([key: t]); text = "" }
        } else {
          act { try await store.send(session, t); text = ""; sent.append(.pending(t, [])) }
        }
      }
    }
    .onAppear { feed.start() }
    .onDisappear { feed.stop() }
    .onReceive(NotificationCenter.default.publisher(for: .jeffBtwTake)) { n in
      guard btw == nil, let a = n.object as? [String], a.count == 2, a[0] == session.id else { return }
      text = a[1] + text; typing = true
    }
  }

  /// In a side question's sheet: from its own question on (before it: the copied history).
  /// Never anything of the session it came from: until the side question's first turn is there, nothing (its
  /// question shows as a bubble above the working line).
  private var shownTurns: [(id: String, me: T3Block?, rest: [T3Block])] {
    guard let btw else { return turns }
    let all = turns
    let texts = all.map { t -> (me: Bool, text: String) in if case .me(let it)? = t.me { return (true, it.text ?? "") } else { return (false, "") } }
    guard let i = BtwFrame.start(texts, btw.question) else { return [] }
    return Array(all[i...])
  }
  private var forkPending: Bool { btw != nil && shownTurns.isEmpty }

  /// T3's words in one answer (its text blocks), for the quote.
  private func answerText(_ blocks: [T3Block]) -> String {
    blocks.compactMap { b -> String? in if case .text(let it) = b { return it.text } else { return nil } }.joined(separator: "\n\n")
  }

  /// Alex's lines alone, everything T3 did until the next one as one card.
  private var turns: [(id: String, me: T3Block?, rest: [T3Block])] {
    var out: [(id: String, me: T3Block?, rest: [T3Block])] = []
    for b in feed.blocks {
      if case .me = b { out.append((b.id, b, [])) }
      else if let last = out.last, last.me == nil { out[out.count - 1].rest.append(b) }
      else { out.append((b.id, nil, [b])) }
    }
    return out
  }

  @ViewBuilder private var header: some View {
    let bits = [feed.info?.project?.name, feed.info?.branch, feed.info?.host].compactMap { $0 }.filter { !$0.isEmpty }
    if !bits.isEmpty {
      Text(bits.joined(separator: " · ")).font(T.meta).foregroundStyle(T.ink2).lineLimit(1)
        .frame(maxWidth: .infinity)
    }
  }

  @ViewBuilder private func block(_ b: T3Block) -> some View {
    switch b {
    case .me(let it): Bubble(text: it.text ?? "")
    case .text(let it): MarkdownText(text: it.text ?? "").environment(\.mediaT3, session.id).environment(\.termSession, btw == nil ? session.id : nil)
    case .thinking(let it): StepsGroup(items: [it])
    case .steps(_, let items): StepsGroup(items: items)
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
      Spacer(minLength: 72)
      MeText(text: text)
    }
  }
}

/// A run of steps (tools, thoughts, subagents) as one quiet line; tap shows each step.
struct StepsGroup: View {
  let items: [T3Item]
  @State private var open = false

  private var tools: [T3Item] { items.filter { $0.kind != "thinking" } }
  private var running: Bool { items.contains { $0.running } }
  private var failed: Int { items.filter(\.failed).count }

  private var summary: String {
    if tools.isEmpty { return "Gedacht" }
    let n = tools.count
    var s = n == 1 ? toolName(tools[0].name) + " · " + oneLine(tools[0].input ?? tools[0].title, 50) : "\(n) Schritte"
    if failed > 0 { s += " · \(failed) fehlgeschlagen" }
    return s
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Button { withAnimation(.snappy(duration: 0.2)) { open.toggle() } } label: {
        HStack(spacing: 8) {
          if running { Spinner().frame(width: 12) } else {
            Image(systemName: tools.isEmpty ? "brain" : "wrench.and.screwdriver").font(.system(size: 11)).foregroundStyle(T.ink3)
          }
          Text(summary).font(T.meta).foregroundStyle(failed > 0 ? T.red : T.ink2).lineLimit(1)
          Spacer(minLength: 0)
          Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(T.ink3)
            .rotationEffect(.degrees(open ? 90 : 0))
        }
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      if open {
        VStack(alignment: .leading, spacing: 10) {
          ForEach(items) { StepRow(item: $0) }
        }
        .padding(.leading, 10).padding(.top, 10)
        .overlay(alignment: .leading) { Rectangle().fill(T.field).frame(width: 2) }
        .padding(.leading, 4)
      }
    }
  }
}

struct StepRow: View {
  let item: T3Item
  @State private var open = false
  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      if item.kind == "thinking" {
        Text(item.text ?? "").font(T.meta).foregroundStyle(T.ink3).italic().lineLimit(open ? nil : 3)
          .onTapGesture { open.toggle() }
      } else {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
          Image(systemName: item.running ? "circle.dotted" : item.failed ? "xmark.circle" : "checkmark.circle")
            .font(.system(size: 11)).foregroundStyle(item.failed ? T.red : T.ink3)
          Text(item.kind == "subagent" ? "Subagent" : toolName(item.name)).font(T.micro).foregroundStyle(T.ink).lineLimit(1).fixedSize()
          Text(oneLine(item.input ?? item.title, 200)).font(T.meta).foregroundStyle(T.ink2).lineLimit(open ? nil : 1)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        if open, let out = item.output ?? item.result, !out.isEmpty {
          Text(String(out.prefix(2000))).font(.system(size: 11, design: .monospaced)).foregroundStyle(T.ink2)
            .padding(8).frame(maxWidth: .infinity, alignment: .leading)
            .background(T.field, in: RoundedRectangle(cornerRadius: 8))
            .textSelection(.enabled)
        }
      }
    }
    .contentShape(Rectangle())
    .onTapGesture { open.toggle() }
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
    VStack(alignment: .leading, spacing: 14) {
      Text("Frage").font(T.rowTitle).foregroundStyle(T.blue)
      ForEach(prompts, id: \.key) { p in
        VStack(alignment: .leading, spacing: 8) {
          Text(p.question).font(T.body).foregroundStyle(T.ink)
          ForEach(p.options, id: \.label) { o in
            Button {
              guard !sending else { return }
              failure = nil
              picked[p.key] = o.label
              if prompts.allSatisfy({ picked[$0.key] != nil }) { send() }
            } label: {
              VStack(alignment: .leading, spacing: 2) {
                Text(o.label).font(T.rowTitle).foregroundStyle(T.ink)
                if let d = o.description, !d.isEmpty { Text(d).font(T.meta).foregroundStyle(T.ink2) }
              }
              .padding(12).frame(maxWidth: .infinity, alignment: .leading)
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
    .padding(16).frame(maxWidth: .infinity, alignment: .leading)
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
    VStack(alignment: .leading, spacing: 12) {
      Text("Freigabe").font(T.rowTitle).foregroundStyle(T.blue)
      Text(item.prompt ?? "").font(.system(size: 13, design: .monospaced)).foregroundStyle(T.ink).lineLimit(12)
      if let r = item.reason, !r.isEmpty { Text(r).font(T.meta).foregroundStyle(T.ink2) }
      HStack {
        Button("Erlauben") { decide(true) }.buttonStyle(PillButtonStyle())
        Button("Ablehnen") { decide(false) }.buttonStyle(PillButtonStyle(primary: false))
      }
    }
    .padding(16).frame(maxWidth: .infinity, alignment: .leading)
    .background(T.bluebg, in: RoundedRectangle(cornerRadius: T.bubbleRadius, style: .continuous))
  }
}
