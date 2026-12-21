import SwiftUI

// A dev or preview server a session left running (a Hermes background worker that listens on a port,
// server/sessions/workers.ts classify). Alex, 21 Dec: it never makes the session "läuft"; it shows quietly as
// "Server läuft · <port>" with its own stop under the session's head, and as "● <port>" on its list rows. The web
// twin is web/src/ui/views/ServerBadge.tsx; stopping calls the same server route.

extension Session {
  /// The servers it left running.
  var servers: [SessionWorker] { (workers ?? []).filter { $0.server == true } }
}

extension SessionWorker {
  /// What it serves: its port, else the worker's label.
  var what: String { port.map(String.init) ?? label }
}

/// One badge per running server, each with its own stop. Shown under every session head (SessionView, JeffChatView),
/// on their own row, so the title in the pill above keeps its room and the status never sits beside a server's dot.
/// When the full badges do not fit (several servers, a narrow phone), each becomes one pill "● 4480" whose stop is in
/// its menu: never two small targets side by side (web twin: the narrow session head, Alex 21 Dec).
struct ServerBadges: View {
  let session: Session
  var body: some View {
    if !session.servers.isEmpty {
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 8) {
          ForEach(session.servers, id: \.id) { w in ServerBadge(sessionId: session.id, worker: w) }
        }
        HStack(spacing: 8) {
          ForEach(session.servers, id: \.id) { w in ServerBadge(sessionId: session.id, worker: w, short: true) }
        }
      }
    }
  }
}

struct ServerBadge: View {
  @Environment(Store.self) private var store
  let sessionId: String
  let worker: SessionWorker
  var short = false
  @State private var stopping = false

  private func stop() {
    stopping = true
    Task {
      do { try await store.stopWorker(sessionId, worker.id) } catch { stopping = false }
    }
  }

  var body: some View {
    Group {
      if short {
        Menu {
          Button(role: .destructive, action: stop) { Label("Server \(worker.what) stoppen", systemImage: "stop.fill") }
        } label: {
          HStack(spacing: 6) {
            Circle().fill(T.green).frame(width: 6, height: 6)
            Text(worker.what).font(.system(size: 12, weight: .medium, design: .monospaced)).monospacedDigit()
              .foregroundStyle(T.ink2).lineLimit(1)
          }
          .padding(.horizontal, 12)
          .frame(height: 28)
          .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Server läuft · \(worker.what)")
        .accessibilityHint("Menü mit Stoppen")
      } else {
        HStack(spacing: 6) {
          Circle().fill(T.green).frame(width: 6, height: 6)
          Text("Server läuft · \(worker.what)").font(.system(size: 12, weight: .medium)).monospacedDigit()
            .foregroundStyle(T.ink2).lineLimit(1)
          Button(action: stop) {
            RoundedRectangle(cornerRadius: 1.5, style: .continuous).fill(T.ink2).frame(width: 8, height: 8)
              .frame(width: 28, height: 28)
              // the touch reaches 44pt tall (Apple's minimum) though the pill stays 28pt
              .contentShape(Rectangle().inset(by: -8))
          }
          .buttonStyle(.plain)
          .disabled(stopping)
          .accessibilityLabel("Server \(worker.what) stoppen")
        }
        .padding(.leading, 10).padding(.trailing, 2)
        .frame(height: 28)
        .fixedSize()
      }
    }
    .glassEffect(.regular, in: Capsule())
    .opacity(stopping ? 0.5 : 1)
    .disabled(stopping)
  }
}

/// The list row's quiet tag: "● 4480" (the ports its servers listen on), nothing without a server.
struct ServerTag: View {
  let session: Session
  var body: some View {
    let sv = session.servers
    if !sv.isEmpty {
      let what = sv.allSatisfy { $0.port != nil } ? sv.map(\.what).joined(separator: ", ") : "Server"
      HStack(spacing: 4) {
        Circle().fill(T.green).frame(width: 5, height: 5)
        Text(what).font(.system(size: 11, weight: .medium, design: .monospaced)).monospacedDigit().foregroundStyle(T.ink3)
      }
      .fixedSize()
      .accessibilityElement(children: .ignore)
      .accessibilityLabel("Server läuft: \(sv.map(\.what).joined(separator: ", "))")
    }
  }
}
