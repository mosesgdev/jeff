// Gelesen (Alex, 22 Dec; PRODUCT.md §8), as web/src/lib/readState.ts: the Eingang shows a session's answer only
// while it is unread, like WhatsApp.
//
// - Read: the app active and this session on screen, the end of the newest answer in view, 2 s without a break
//   (ReadState.step). Or Alex wrote to the session (at once, on the server). Opening alone is not reading: `seenAt`
//   stays the "neu" of Home and is never read as "gelesen".
// - The server keeps the read answer as `readStateAt` and takes it only while that answer is still the current one.
// - Only a plain answer leaves (isReadAnswer). A wait, an answer with choices and a failure stay.
// - The card goes when Alex leaves the session (ReadHold keeps the state from opening), never while he reads.
// - "Als ungelesen markieren" brings it back; an open session is not read again until he left and came back.
import Foundation
import Observation
import SwiftUI

enum ReadState {
  /// How long the end of the answer must be in view, app active, without a break.
  static let readMs: Double = 2000

  /// A plain answer Alex has read: not in the Eingang (and so in no count of it).
  static func isReadAnswer(_ s: Session) -> Bool {
    guard s.state == .replied, s.ask?.options.isEmpty != false else { return false }
    guard let r = s.readStateAt else { return false }
    return r == (s.stateAt ?? s.updatedAt)
  }

  /// The reading clock of one open session; `key` names the answer on screen.
  struct Clock: Equatable { var key: String?; var since: Double?; var done: String? }

  /// One look: `ok` = active, on screen, the answer's end in view. `fire` once per answer after readMs without a break.
  static func step(_ c: Clock, key: String?, ok: Bool, now: Double) -> (clock: Clock, fire: Bool) {
    guard let key, ok else { return (Clock(key: key, since: nil, done: c.done), false) }
    let since = c.key == key && c.since != nil ? c.since! : now
    let fire = now - since >= readMs && c.done != key
    return (Clock(key: key, since: since, done: fire ? key : c.done), fire)
  }
}

/// While a session is open: the Eingang keeps the read state it had at opening until Alex leaves it.
@MainActor @Observable
final class ReadHold {
  static let shared = ReadHold()
  private struct Held { var n: Int; var known: Bool; var at: Double?; var blocked: Bool }
  private var held: [String: Held] = [:]

  func open(_ id: String) {
    if held[id] != nil { held[id]!.n += 1 } else { held[id] = Held(n: 1, known: false, at: nil, blocked: false) }
  }
  func close(_ id: String) {
    guard var h = held[id] else { return }
    h.n -= 1
    held[id] = h.n <= 0 ? nil : h
  }
  /// The read state at opening, once.
  func know(_ id: String, _ readStateAt: Double?) {
    guard var h = held[id], !h.known else { return }
    h.known = true; h.at = readStateAt
    held[id] = h
  }
  /// "Als ungelesen markieren": back at once; an open session is not read by this visit.
  func unread(_ id: String) {
    guard var h = held[id] else { return }
    h.known = true; h.at = nil; h.blocked = true
    held[id] = h
  }
  func blocked(_ id: String) -> Bool { held[id]?.blocked == true }
  /// The session as the Eingang sees it.
  func view(_ s: Session) -> Session {
    guard let h = held[s.id], h.known else { return s }
    var x = s
    x.readStateAt = h.at
    return x
  }
}

/// Whether the end of the newest answer is in view: the transcript's end marker reports it (Transcript, T3SessionView).
@MainActor @Observable
final class ReadWatch {
  var endInView = false
}

private struct ReadWatchKey: EnvironmentKey { static let defaultValue: ReadWatch? = nil }
extension EnvironmentValues {
  var readWatch: ReadWatch? {
    get { self[ReadWatchKey.self] }
    set { self[ReadWatchKey.self] = newValue }
  }
}

/// The transcript's end (after the newest answer): tells the session's ReadWatch whether it is in view.
extension ScrollViewProxy {
  /// A chat's first scroll to its end: once now and once more when the lazy rows above have their real height (the
  /// first scroll lands on their estimate, up to a screen short of the end). `defaultScrollAnchor(.bottom)` instead
  /// left the T3 chat blank at times.
  @MainActor func scrollToEnd() {
    scrollTo("end", anchor: .bottom)
    let proxy = self
    Task { @MainActor in
      for ms in [150, 450] {
        try? await Task.sleep(for: .milliseconds(ms))
        proxy.scrollTo("end", anchor: .bottom)
      }
    }
  }
}

struct ReadEnd: View {
  @Environment(\.readWatch) private var watch
  var body: some View {
    Color.clear.frame(height: 1)
      .onScrollVisibilityChange(threshold: 0.5) { v in watch?.endInView = v }
      .onDisappear { watch?.endInView = false }
  }
}

/// On a session's screen: holds the Eingang card until Alex leaves, and marks the answer read after 2 s in view.
struct ReadTracking: ViewModifier {
  @Environment(Store.self) private var store
  @Environment(\.scenePhase) private var phase
  let session: Session?
  @State private var watch = ReadWatch()
  @State private var shown: String?

  /// The answer that can be read now: a plain answer, not read yet, and the transcript ends with it.
  private var key: String? {
    guard let s = session, let at = s.stateAt, s.state == .replied, s.ask?.options.isEmpty != false, s.readStateAt != at else { return nil }
    return "\(s.id)|\(at)"
  }

  func body(content: Content) -> some View {
    content
      .environment(\.readWatch, watch)
      .onAppear { if let id = session?.id { shown = id; ReadHold.shared.open(id); ReadHold.shared.know(id, session?.readStateAt) } }
      .onDisappear { if let id = shown { ReadHold.shared.close(id); shown = nil } }
      .onChange(of: session?.id) { _, id in
        if let old = shown { ReadHold.shared.close(old) }
        shown = id
        if let id { ReadHold.shared.open(id); ReadHold.shared.know(id, session?.readStateAt) }
      }
      .task(id: key) {
        guard let key, let s = session, let at = s.stateAt else { return }
        var c = ReadState.Clock()
        while !Task.isCancelled {
          let ok = phase == .active && watch.endInView && shown == s.id && !ReadHold.shared.blocked(s.id)
          let r = ReadState.step(c, key: key, ok: ok, now: Date().timeIntervalSince1970 * 1000)
          c = r.clock
          if r.fire { await store.read(s, stateAt: at); return }
          try? await Task.sleep(for: .milliseconds(250))
        }
      }
  }
}

extension View {
  /// Gelesen for this session's screen (Core/ReadState.swift).
  func readTracking(_ session: Session?) -> some View { modifier(ReadTracking(session: session)) }
}
