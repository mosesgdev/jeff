// Nebenfrage (/btw) and Abzweigen (/branch) from a session's composer (DESIGN.md "Nebenfrage (/btw) und
// Abzweigen (/branch)"). /btw opens the side question as a sheet over its session (the phone has no pane
// beside it): it knows the session's history, never writes into it. "In Hauptsession übernehmen" puts the
// answer as a quote into the session's composer, Alex sends himself; "Verwerfen" only closes the sheet. The
// side question stays as a row under its session ("btw") and opens from there again, as this sheet.
import SwiftUI

extension SlashCommand {
  /// Jeff's own commands in a session's composer (Core/Slash.swift has the menu).
  static let session = [
    SlashCommand(name: "btw", desc: "Nebenfrage: eigene Session daneben, kennt diesen Verlauf, schreibt nicht hinein"),
    SlashCommand(name: "branch", desc: "Abzweigen: ganze Session kopieren und dort dauerhaft weiterarbeiten"),
  ]
  /// "/btw Frage" → ("btw", "Frage"); nil for anything else.
  static func parse(_ text: String) -> (cmd: String, rest: String)? {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    for c in ["btw", "branch"] {
      let p = "/" + c
      if t == p { return (c, "") }
      if t.hasPrefix(p), let next = t.dropFirst(p.count).first, next.isWhitespace {
        return (c, String(t.dropFirst(p.count)).trimmingCharacters(in: .whitespacesAndNewlines))
      }
    }
    return nil
  }
}

/// What a session view does with its composer's /btw and /branch, and the side question's sheet.
@MainActor @Observable final class BtwHost {
  /// The open side question: its session id, or "" while a new one starts (or was refused).
  var open: String?
  var pending: String?
  var error: String?
  /// /branch made a copy: the view opens it.
  var branched: String?

  /// Handles a composer's text when it is a command; false = an ordinary message.
  func handle(_ text: String, parent: Session, store: Store) -> Bool {
    guard let (cmd, rest) = SlashCommand.parse(text) else { return false }
    if cmd == "btw" { ask(rest, parent: parent, store: store) }
    else {
      Task {
        do { branched = try await store.branch(parent, side: false, prompt: rest.isEmpty ? nil : rest).id } catch { self.error = error.localizedDescription }
      }
    }
    return true
  }

  func ask(_ q: String, parent: Session, store: Store) {
    error = nil
    open = ""
    guard !q.isEmpty else { pending = nil; return }
    pending = q
    Task {
      do {
        let n = try await store.branch(parent, side: true, prompt: q)
        Dictation.shared.move(from: "btw:\(parent.id)", to: n.id)
        pending = nil; open = n.id
      } catch { self.error = error.localizedDescription }
    }
  }
}

/// The quote a side question's answer becomes in its session's composer.
func btwQuote(_ answer: String, title: String) -> String {
  "Aus Nebenfrage „\(title)“:\n" + answer.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n", omittingEmptySubsequences: false).map { "> " + $0 }.joined(separator: "\n") + "\n\n"
}

/// The side question's first turn carries a fixed frame (web/src/lib/btw.ts): the mark first, the question after
/// "--- Frage ---". Shown is only the question.
enum BtwFrame {
  static let mark = "[Nebenfrage aus der Session"
  static let ask = "--- Frage ---"
  static let note = "\n\n[Jeff · App]\n"
  static func question(_ text: String) -> String {
    let t = text.components(separatedBy: note)[0]
    guard t.hasPrefix(mark), let r = t.range(of: ask, options: .backwards) else { return t }
    return String(t[r.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
  }
  /// Index of the side question's first turn: the last framed user turn; for side questions from before the
  /// frame, the last user turn that is exactly the question. nil = not stored yet.
  static func start(_ texts: [(me: Bool, text: String)], _ q: String?) -> Int? {
    if let i = texts.lastIndex(where: { $0.me && $0.text.hasPrefix(mark) }) { return i }
    let q = q?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    guard !q.isEmpty else { return nil }
    return texts.lastIndex(where: { $0.me && $0.text.components(separatedBy: note)[0].trimmingCharacters(in: .whitespacesAndNewlines) == q })
  }
}

/// The side question's own chat, never anything of the session it came from. Until its first turn is stored,
/// only the question (pending: the caller shows "Denkt nach").
func fromFork(_ lines: [ChatLine], _ q: String?) -> (lines: [ChatLine], pending: Bool) {
  guard let i = BtwFrame.start(lines.map { ($0.role == .me, $0.text) }, q) else {
    let t = q?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    // What Alex already wrote after it stays below the question.
    return ((t.isEmpty ? [] : [ChatLine(id: "btw-question", role: .me, text: t)]) + lines.filter { $0.id.hasPrefix(ChatLine.pendingPrefix) }, true)
  }
  var out = Array(lines[i...])
  out[0] = ChatLine(id: out[0].id, role: .me, text: BtwFrame.question(out[0].text), images: out[0].images, files: out[0].files, at: out[0].at)
  return (out, false)
}

/// The side question's sheet: head (btw, title, close), one grey line what it knows, then its chat with the
/// two buttons under each finished answer. A T3 side question shows T3's own session view.
struct BtwSheet: View {
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  let parent: Session
  let host: BtwHost
  /// "In Hauptsession übernehmen": the answer as a quote into the session's composer.
  let take: (String) -> Void

  @State private var text = ""
  @State private var history = History()
  @State private var busy = false
  @State private var error: String?
  @FocusState private var typing: Bool

  private var side: Session? { host.open.flatMap { id in id.isEmpty ? nil : store.sessions.first { $0.id == id } } }
  private var title: String { side?.title ?? host.pending.map { String($0.prefix(70)) } ?? "Neue Nebenfrage" }

  var body: some View {
    Group {
      if let s = side {
        if s.isT3 {
          T3SessionView(session: s, btw: BtwActions(take: { t in take(btwQuote(t, title: s.title)); dismiss() }, drop: { dismiss() }, question: s.forkQuestion))
        } else {
          hermes(s)
        }
      } else {
        draft
      }
    }
    // The chat runs under the head and fades out there, like every session's; at rest it starts below that fade.
    .overviewHead {
      VStack(spacing: 0) {
        HStack(spacing: T.gap) {
          MiniTag(text: "btw")
          Text(title).font(.headline).foregroundStyle(T.ink).lineLimit(1)
          Spacer(minLength: T.gap)
          Button { dismiss() } label: {
            Image(systemName: "xmark").font(.system(size: 14, weight: .semibold)).foregroundStyle(T.ink2)
              .frame(width: 32, height: 32).background(T.chip, in: Circle())
              .padding(T.s15).contentShape(Rectangle()).padding(-T.s15)
          }
          .accessibilityLabel("Nebenfrage schließen")
        }
        .padding(.horizontal, T.pad).padding(.top, T.s4).padding(.bottom, T.s3)
        Text("Kennt den Verlauf von „\(parent.title)“ bis hier. Schreibt nicht hinein.")
          .font(T.meta).foregroundStyle(T.ink2)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, T.padRowX).padding(.vertical, T.padRowY)
          .background(T.chip.opacity(0.6), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
          .padding(.horizontal, T.pad)
      }
      .background { HeadGround() }
    }
    .background(T.ground)
    // A side question's transcript is not its parent's answer: it never reads it.
    .environment(\.readWatch, nil)
  }

  /// A Hermes side question: the same transcript as every session, from its question on.
  @ViewBuilder private func hermes(_ s: Session) -> some View {
    let fork = fromFork(store.shown(s.id, history.stored), s.forkQuestion)
    let shown = fork.lines
    Transcript(lines: shown, working: busy || s.state == .running || fork.pending, waiting: s.state == .waiting ? s : nil, error: error, sessionId: s.id, runnable: false, after: { i, text in
      // Kopieren under every answer; the one pair only under the last answer, once it is finished.
      AnyView(VStack(alignment: .leading, spacing: T.gap) {
        CopyAnswer(text: text)
        if i == shown.count - 1 && !(busy || s.state == .running || fork.pending) {
          BtwButtons(take: { take(btwQuote(text, title: s.title)); dismiss() }, drop: { dismiss() })
        }
      })
    }) {
      Text("Die Nebenfrage startet …").font(T.ui).foregroundStyle(T.ink2).padding(.top, T.gapSec)
    }
    .chatFoot {
      PillStrip(input: fork.pending ? PillInput(turn: true) : .hermes(s, store: store, busy: busy, kids: false))
      Composer(text: $text, place: s.id, placeholder: "Nebenfrage weiterführen", busy: busy, focus: $typing) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        text = ""
        busy = true; error = nil
        Task {
          do { try await store.send(s, t) } catch { text = t; self.error = error.localizedDescription }
          busy = false
        }
      }
    }
    .task(id: "\(s.id)|\(s.stateAt ?? 0)|\(store.reloads)") { if history.id != s.id { history.open(s.id) }; try? await history.read(store) }
    .task(id: store.missing(s.id)?.line.id) { await history.follow(s.id, store) }
  }

  /// No side question yet (asked without words), starting, or refused: the question and its own composer.
  private var draft: some View {
    VStack(alignment: .leading, spacing: T.s3) {
      if let q = host.pending {
        HStack { Spacer(minLength: T.s8); Bubble(text: q) }
        if host.error == nil { Text("Die Nebenfrage startet …").font(T.ui).foregroundStyle(T.ink2) }
      }
      if let e = host.error { Text(e).font(T.meta).foregroundStyle(T.red) }
      Spacer()
    }
    .padding(.horizontal, T.pad).padding(.top, T.s2)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .safeAreaInset(edge: .bottom) {
      Composer(text: $text, place: "btw:\(parent.id)", placeholder: "Deine Nebenfrage", busy: host.pending != nil && host.error == nil, focus: $typing) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        text = ""
        host.ask(t, parent: parent, store: store)
      }
    }
    .onAppear {
      if host.error != nil, let q = host.pending { text = q }
      if host.pending == nil { typing = true }
    }
    .onChange(of: host.error) { if host.error != nil, let q = host.pending { text = q } }
  }
}

/// What a session view shows under a side question's answers.
struct BtwActions {
  let take: (String) -> Void
  let drop: () -> Void
  let question: String?
}

/// "Kopieren" under an answer of a side question (the same under every answer).
struct CopyAnswer: View {
  let text: String
  @State private var done = false
  var body: some View {
    Button {
      UIPasteboard.general.string = text
      done = true
      Task { try? await Task.sleep(for: .seconds(1.5)); done = false }
    } label: {
      Label(done ? "Kopiert" : "Kopieren", systemImage: done ? "checkmark" : "doc.on.doc")
        .font(T.meta).foregroundStyle(T.ink2)
    }
    .buttonStyle(.plain)
    .padding(.leading, T.inset)
  }
}

/// "In Hauptsession übernehmen" (primary, ink) and "Verwerfen" (outlined): one pair per side question, under
/// its last finished answer.
struct BtwButtons: View {
  let take: () -> Void
  let drop: () -> Void
  var body: some View {
    HStack(spacing: T.gap) {
      Button(action: take) {
        Text("In Hauptsession übernehmen").font(.subheadline.weight(.semibold)).foregroundStyle(T.onInk)
          .padding(.horizontal, T.padRowX).padding(.vertical, T.s2)
          .background(T.ink, in: Capsule())
      }
      Button(action: drop) {
        Text("Verwerfen").font(.subheadline.weight(.medium)).foregroundStyle(T.ink)
          .padding(.horizontal, T.padRowX).padding(.vertical, T.s2)
          .overlay(Capsule().stroke(T.ink.opacity(0.2), lineWidth: 1))
      }
    }
    .buttonStyle(.plain)
    .padding(.top, T.s05)
  }
}

extension View {
  /// The side question's sheet over a session view, and the /branch copy it opens.
  func btwSheet(_ host: BtwHost, parent: Session?, take: @escaping (String) -> Void) -> some View {
    modifier(BtwSheetModifier(host: host, parent: parent, take: take))
  }
}

private struct BtwSheetModifier: ViewModifier {
  @Bindable var host: BtwHost
  let parent: Session?
  let take: (String) -> Void
  private var shown: Binding<Bool> {
    Binding(get: { host.open != nil && parent != nil }, set: { if !$0 { host.open = nil; host.pending = nil; host.error = nil } })
  }
  func body(content: Content) -> some View {
    content
      .sheet(isPresented: shown) {
        if let parent { BtwSheet(parent: parent, host: host, take: take).leavesForLinks().presentationDetents([.large]).presentationDragIndicator(.visible) }
      }
      .navigationDestination(item: $host.branched) { SessionView(id: $0) }
  }
}
