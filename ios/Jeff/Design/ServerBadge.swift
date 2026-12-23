import SwiftUI

// A dev or preview server a session left running (a Hermes background worker that listens on a port,
// server/sessions/workers.ts classify). Alex, 21 Dec: it never makes the session "läuft"; it shows quietly as
// "Server läuft · <port>" with its own stop under the session's head, and as "● <port>" on its list rows. The web
// twin is web/src/ui/views/ServerBadge.tsx; stopping calls the same server route.
// A watcher (Wächter, Alex 22 Dec: it only waits for something) shows beside them as "Wächter läuft im Hintergrund";
// its stop asks first. Batch workers that hold a session after its turn show one quiet line in the transcript
// (BackgroundLine) instead of "Denkt nach".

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
    if !session.servers.isEmpty || !session.waiters.isEmpty {
      ViewThatFits(in: .horizontal) {
        HStack(spacing: T.gap) {
          ForEach(session.servers, id: \.id) { w in ServerBadge(sessionId: session.id, worker: w) }
          ForEach(session.waiters, id: \.id) { w in WaitBadge(sessionId: session.id, worker: w) }
        }
        HStack(spacing: T.gap) {
          ForEach(session.servers, id: \.id) { w in ServerBadge(sessionId: session.id, worker: w, short: true) }
          ForEach(session.waiters, id: \.id) { w in WaitBadge(sessionId: session.id, worker: w, short: true) }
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
          HStack(spacing: T.gapIcon) {
            Circle().fill(T.green).frame(width: 6, height: 6)
            Text(worker.what).font(.system(size: 12, weight: .medium, design: .monospaced)).monospacedDigit()
              .foregroundStyle(T.ink2).lineLimit(1)
          }
          .padding(.horizontal, T.padCtl)
          .frame(height: 28)
          .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Server läuft · \(worker.what)")
        .accessibilityHint("Menü mit Stoppen")
      } else {
        HStack(spacing: T.gapIcon) {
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
        .padding(.leading, T.s2).padding(.trailing, T.s05)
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
      HStack(spacing: T.gapDense) {
        Circle().fill(T.green).frame(width: 5, height: 5)
        Text(what).font(.system(size: 11, weight: .medium, design: .monospaced)).monospacedDigit().foregroundStyle(T.ink3)
      }
      .fixedSize()
      .accessibilityElement(children: .ignore)
      .accessibilityLabel("Server läuft: \(sv.map(\.what).joined(separator: ", "))")
    }
  }
}

/// A watcher the session left waiting: "◯ Wächter läuft im Hintergrund ■" (short: "◯ Wächter", its stop in a menu).
/// The stop asks first ("Wächter stoppen?"), like the web's badge.
struct WaitBadge: View {
  @Environment(Store.self) private var store
  let sessionId: String
  let worker: SessionWorker
  var short = false
  @State private var stopping = false
  @State private var asking = false

  private func stop() {
    stopping = true
    Task {
      do { try await store.stopWorker(sessionId, worker.id) } catch { stopping = false }
    }
  }

  /// A ring, not a dot: it waits, it does not serve.
  private var ring: some View { Circle().strokeBorder(T.ink3, lineWidth: 1.5).frame(width: 7, height: 7) }

  var body: some View {
    Group {
      if short {
        Menu {
          Button(role: .destructive) { asking = true } label: { Label("Wächter stoppen", systemImage: "stop.fill") }
        } label: {
          HStack(spacing: T.gapIcon) {
            ring
            Text("Wächter").font(.system(size: 12, weight: .medium)).foregroundStyle(T.ink2).lineLimit(1)
          }
          .padding(.horizontal, T.padCtl)
          .frame(height: 28)
          .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Wächter läuft im Hintergrund")
        .accessibilityHint("Menü mit Stoppen")
      } else {
        HStack(spacing: T.gapIcon) {
          ring
          Text("Wächter läuft im Hintergrund").font(.system(size: 12, weight: .medium))
            .foregroundStyle(T.ink2).lineLimit(1)
          Button { asking = true } label: {
            RoundedRectangle(cornerRadius: 1.5, style: .continuous).fill(T.ink2).frame(width: 8, height: 8)
              .frame(width: 28, height: 28)
              .contentShape(Rectangle().inset(by: -8))
          }
          .buttonStyle(.plain)
          .disabled(stopping)
          .accessibilityLabel("Wächter stoppen")
        }
        .padding(.leading, T.s2).padding(.trailing, T.s05)
        .frame(height: 28)
        .fixedSize()
      }
    }
    .glassEffect(.regular, in: Capsule())
    .opacity(stopping ? 0.5 : 1)
    .disabled(stopping)
    .confirmationDialog("Wächter stoppen?", isPresented: $asking, titleVisibility: .visible) {
      Button("Stoppen", role: .destructive, action: stop)
      Button("Abbrechen", role: .cancel) {}
    } message: {
      Text(worker.label)
    }
  }
}

/// Batch workers still run after the agent's turn: "Arbeitet im Hintergrund · run_batch.sh 010" (no shimmer, no
/// "Denkt nach": that is only for a real turn). Web twin: BackgroundLine in ServerBadge.tsx.
struct BackgroundLine: View {
  let workers: [SessionWorker]
  var body: some View {
    if let first = workers.first {
      HStack(spacing: T.gap) {
        Circle().fill(T.green).frame(width: 6, height: 6)
        Text("Arbeitet im Hintergrund").font(T.meta).foregroundStyle(T.ink3)
        Text(first.label + (workers.count > 1 ? " + \(workers.count - 1)" : ""))
          .font(.system(size: 12, weight: .medium, design: .monospaced)).foregroundStyle(T.ink3.opacity(0.8))
          .lineLimit(1).truncationMode(.tail)
      }
      .padding(.leading, T.inset).padding(.top, T.s1).padding(.bottom, T.workRoom)
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityElement(children: .ignore)
      .accessibilityLabel("Arbeitet im Hintergrund: \(workers.map(\.label).joined(separator: ", "))")
    }
  }
}
