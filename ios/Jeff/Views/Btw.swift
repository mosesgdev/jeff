// Nebenfrage (/btw) and Abzweigen (/branch) from a session's composer (DESIGN.md "Nebenfrage (/btw) und
// Abzweigen (/branch)"). /btw opens the side question as a sheet over its session (the phone has no pane
// beside it): it knows the session's history, never writes into it. "In Hauptsession übernehmen" puts the
// answer as a quote into the session's composer, Alex sends himself; "Verwerfen" only closes the sheet. The
// side question stays as a row under its session ("btw") and opens from there again, as this sheet.
import SwiftUI

struct SlashCommand: Hashable, Sendable {
  let cmd: String
  let hint: String
  static let session = [
    SlashCommand(cmd: "/btw", hint: "Nebenfrage: eigene Session daneben, kennt diesen Verlauf, schreibt nicht hinein"),
    SlashCommand(cmd: "/branch", hint: "Abzweigen: ganze Session kopieren und dort dauerhaft weiterarbeiten"),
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

/// The menu over a composer while its text is "/" and the start of a command.
struct SlashMenu: View {
  let commands: [SlashCommand]
  @Binding var text: String
  private var hits: [SlashCommand] {
    guard text.hasPrefix("/"), !text.contains(where: \.isWhitespace) else { return [] }
    return commands.filter { $0.cmd.hasPrefix(text.lowercased()) }
  }
  var body: some View {
    if !hits.isEmpty {
      VStack(alignment: .leading, spacing: 2) {
        ForEach(Array(hits.enumerated()), id: \.element) { i, c in
          Button { text = c.cmd + " " } label: {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
              Text(c.cmd).font(.system(.subheadline, design: .monospaced)).foregroundStyle(T.ink).frame(minWidth: 64, alignment: .leading)
              Text(c.hint).font(T.meta).foregroundStyle(T.ink2).multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, 10).padding(.vertical, 8)
            .background(i == 0 ? T.chip.opacity(0.7) : .clear, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityLabel("\(c.cmd): \(c.hint)")
        }
      }
      .padding(6)
      .background(T.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
      .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(T.ink.opacity(0.08), lineWidth: 1))
      .shadow(color: .black.opacity(0.12), radius: 10, y: 3)
      .transition(.opacity)
    }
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
        pending = nil; open = n.id
      } catch { self.error = error.localizedDescription }
    }
  }
}

/// The quote a side question's answer becomes in its session's composer.
func btwQuote(_ answer: String, title: String) -> String {
  "Aus Nebenfrage „\(title)“:\n" + answer.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n", omittingEmptySubsequences: false).map { "> " + $0 }.joined(separator: "\n") + "\n\n"
}

/// From the side question's own first message on (before it: the history copied from the session); a first
/// message that carries the history as text shows only the question.
func fromFork(_ lines: [ChatLine], _ q: String?) -> [ChatLine] {
  let mark = "[Nebenfrage aus der Session", ask = "--- Frage ---"
  let out = lines.map { l -> ChatLine in
    guard l.role == .me, l.text.hasPrefix(mark), let r = l.text.range(of: ask, options: .backwards) else { return l }
    return ChatLine(id: l.id, role: l.role, text: String(l.text[r.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines))
  }
  guard let q, !q.isEmpty else { return out }
  let head = String(q.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
  if let i = out.indices.first(where: { out[$0].role == .me && (out[$0].text.hasPrefix(head) || lines[$0].text.hasPrefix(mark)) }) { return Array(out[i...]) }
  return out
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
  @State private var lines: [ChatLine]?
  @State private var busy = false
  @State private var error: String?
  @FocusState private var typing: Bool

  private var side: Session? { host.open.flatMap { id in id.isEmpty ? nil : store.sessions.first { $0.id == id } } }
  private var title: String { side?.title ?? host.pending.map { String($0.prefix(70)) } ?? "Neue Nebenfrage" }

  var body: some View {
    VStack(spacing: 0) {
      HStack(spacing: 8) {
        BtwTag()
        Text(title).font(.headline).foregroundStyle(T.ink).lineLimit(1)
        Spacer(minLength: 8)
        Button { dismiss() } label: {
          Image(systemName: "xmark").font(.system(size: 14, weight: .semibold)).foregroundStyle(T.ink2)
            .frame(width: 32, height: 32).background(T.chip, in: Circle())
        }
        .accessibilityLabel("Nebenfrage schließen")
      }
      .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, 10)
      Text("Kennt den Verlauf von „\(parent.title)“ bis hier. Schreibt nicht hinein.")
        .font(T.meta).foregroundStyle(T.ink2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(T.chip.opacity(0.6), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .padding(.horizontal, 16).padding(.bottom, 6)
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
    .background(T.ground)
  }

  /// A Hermes side question: the same transcript as every session, from its question on.
  @ViewBuilder private func hermes(_ s: Session) -> some View {
    let shown = fromFork(lines ?? [], s.forkQuestion)
    Transcript(lines: shown, working: busy || s.state == .running, waiting: s.state == .waiting ? s : nil, error: error, activity: store.activity[s.id], sessionId: s.id, after: { i, text in
      // Under each finished answer (not the one still being written).
      AnyView(Group {
        if !(s.state == .running && i == shown.count - 1) {
          BtwButtons(take: { take(btwQuote(text, title: s.title)); dismiss() }, drop: { dismiss() })
        }
      })
    }) {
      Text("Die Nebenfrage startet …").font(T.ui).foregroundStyle(T.ink2).padding(.top, 24)
    }
    .safeAreaInset(edge: .bottom) {
      Composer(text: $text, placeholder: "Nebenfrage weiterführen", busy: busy, focus: $typing) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        let p = ChatLine.pending(t, [])
        lines = (lines ?? []) + [p]; text = ""
        busy = true; error = nil
        Task {
          do { try await store.send(s, t) } catch { lines?.removeAll { $0.id == p.id }; text = t; self.error = error.localizedDescription }
          busy = false
        }
      }
    }
    .task(id: s.stateAt) { lines = (try? await Chat.messages(s.id)) ?? lines }
  }

  /// No side question yet (asked without words), starting, or refused: the question and its own composer.
  private var draft: some View {
    VStack(alignment: .leading, spacing: 12) {
      if let q = host.pending {
        HStack { Spacer(minLength: 40); Bubble(text: q) }
        if host.error == nil { Text("Die Nebenfrage startet …").font(T.ui).foregroundStyle(T.ink2) }
      }
      if let e = host.error { Text(e).font(T.meta).foregroundStyle(T.red) }
      Spacer()
    }
    .padding(.horizontal, 16).padding(.top, 8)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .safeAreaInset(edge: .bottom) {
      Composer(text: $text, placeholder: "Deine Nebenfrage", busy: host.pending != nil && host.error == nil, focus: $typing) {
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

/// "In Hauptsession übernehmen" (primary, ink) and "Verwerfen" (outlined).
struct BtwButtons: View {
  let take: () -> Void
  let drop: () -> Void
  var body: some View {
    HStack(spacing: 8) {
      Button(action: take) {
        Text("In Hauptsession übernehmen").font(.subheadline.weight(.semibold)).foregroundStyle(T.onInk)
          .padding(.horizontal, 14).padding(.vertical, 8)
          .background(T.ink, in: Capsule())
      }
      Button(action: drop) {
        Text("Verwerfen").font(.subheadline.weight(.medium)).foregroundStyle(T.ink)
          .padding(.horizontal, 14).padding(.vertical, 8)
          .overlay(Capsule().stroke(T.ink.opacity(0.2), lineWidth: 1))
      }
    }
    .buttonStyle(.plain)
    .padding(.top, 2)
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
        if let parent { BtwSheet(parent: parent, host: host, take: take).presentationDetents([.large]).presentationDragIndicator(.visible) }
      }
      .navigationDestination(item: $host.branched) { SessionView(id: $0) }
  }
}
