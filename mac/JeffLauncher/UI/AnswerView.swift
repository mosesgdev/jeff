// Jeff's answer in the panel: Alex's question, then Jeff's turn as Markdown while it streams, and what he does
// right now ("denkt nach", a tool) under it. Follow-ups go into the same session; ⌘J opens it in the main window.
import SwiftUI

struct AnswerView: View {
  let launcher: Launcher
  @State private var height: CGFloat = 0

  private var jeff: JeffStore { launcher.jeff }
  private var session: Session? { jeff.session(launcher.st.session) }
  private var running: Bool { jeff.asking != nil || session?.state == .running || (session == nil && launcher.st.session == nil) }

  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        VStack(alignment: .leading, spacing: 14) {
          ForEach(jeff.turns) { t in
            // The question and the answer rise 4px and fade in, 60ms apart (DESIGN.md "Spotlight").
            TurnView(turn: t, jeff: jeff)
              .transition(.opacity.combined(with: .offset(y: 4)).animation(.easeOut(duration: 0.18).delay(t.role == .jeff ? 0.06 : 0)))
          }
          if running {
            HStack(spacing: 8) {
              Spinner(size: 11, label: status)
            }
            .padding(.leading, M.markSlot + 10)
          } else if let s = session, s.state == .waiting || !(s.ask?.options ?? []).isEmpty {
            WaitingNote(session: s, launcher: launcher)
          }
          Color.clear.frame(height: 1).id("end")
        }
        .padding(M.inset)
        .animation(.easeOut(duration: 0.18), value: jeff.turns.count)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
      }
      .scrollIndicators(.automatic)
      .frame(height: min(max(height, 80), 430))
      .onChange(of: jeff.turns) { proxy.scrollTo("end", anchor: .bottom) }
    }
  }

  private var status: String {
    if jeff.asking != nil { return "startet" }
    return jeff.activity[launcher.st.session ?? ""] ?? "denkt nach"
  }
}

struct TurnView: View {
  let turn: Turn
  let jeff: JeffStore
  var body: some View {
    switch turn.role {
    case .me:
      HStack(alignment: .firstTextBaseline, spacing: 10) {
        Text("Du").font(M.label).foregroundStyle(M.muted).frame(width: M.markSlot)
        Text(turn.text).font(M.body.weight(.medium)).foregroundStyle(M.ink).textSelection(.enabled)
          .fixedSize(horizontal: false, vertical: true)
      }
    case .jeff:
      HStack(alignment: .top, spacing: 10) {
        JeffStill(size: 22).frame(width: M.markSlot).padding(.top, -3)
        MarkdownBlocks(text: turn.text) { native in jeff.sessions.first { $0.id.hasSuffix("~" + native) }?.title }
      }
    case .note:
      Text(turn.text).font(M.meta).foregroundStyle(M.muted).padding(.leading, M.markSlot + 10)
    }
  }
}

/// Jeff asks back in the answer screen: say so (blue: it waits for Alex) and how to answer.
struct WaitingNote: View {
  let session: Session
  let launcher: Launcher
  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 6) {
        Circle().fill(M.blue).frame(width: 7, height: 7)
        Text(session.isApproval ? "Freigabe" : "Frage").font(.system(size: 12, weight: .medium)).foregroundStyle(M.blue)
      }
      if let q = session.ask?.question { Text(q).font(M.body).foregroundStyle(M.ink) }
      Text("Antworte im Feld oben, ↵ schickt es.").font(M.meta).foregroundStyle(M.muted)
    }
    .padding(.leading, M.markSlot + 10)
  }
}
