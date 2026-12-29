// The iPhone's part in a voice call from the Apple Watch ("Jeff fragen"): it relays the watch's frames
// (Shared/Watch/CallWire.swift) to one WebSocket on Jeff's server (/api/voice/watch, the device token like every
// other request) and the server's frames back to the watch. It only does one thing itself: a `delegate` frame
// (the voice model hands a question to Jeff) is asked in Jeff's chat session (WatchActions.delegate) and the
// answer goes back to the server. The watch may send only start, audio, mute, hang-up, ping and cut; anything else
// is dropped.
//
// Nothing here is tied to the main actor: WatchConnectivity and URLSession call back on their own queues
// (a closure that inherits @MainActor traps there, see the PhoneLink crash of 22 Dec). All state lives on `q`.
//
// The call never outlives the watch: no frame from it for `quiet` seconds (it pings every 2 s, also when muted),
// the watch not reachable, or the socket gone, and the call is hung up on both ends. A hang-up of the relay's own
// says why (`bye`), so the server's log tells a watch that hung up from one that went away.
import Foundation
import UIKit
import WatchConnectivity

final class WatchCallRelay: @unchecked Sendable {
  static let shared = WatchCallRelay(actions: WatchBridge.shared.actions)

  private let q = DispatchQueue(label: "dev.mosesgdev.jeff.watch-call")
  private let actions: WatchActions
  private let quiet: TimeInterval = 8
  private var task: URLSessionWebSocketTask?
  private var call: UInt32 = 0
  private var lastWatch = Date()
  private var watchdog: DispatchSourceTimer?
  private var asks: [Task<Void, Never>] = []

  init(actions: WatchActions) { self.actions = actions }

  #if DEBUG
  private var dbgIn = 0, dbgOrder = 0, dbgNext = -1
  private var dbgVoices = 0, dbgGaps = 0, dbgMaxGap = 0.0
  private var dbgVoiceAt: Date?
  #endif

  /// A call may run for minutes; the server ends it after 15 at the latest.
  private static let net: URLSession = {
    let c = URLSessionConfiguration.default
    c.timeoutIntervalForRequest = 30
    c.timeoutIntervalForResource = 20 * 60
    c.waitsForConnectivity = false
    return URLSession(configuration: c)
  }()

  /// The socket of a call the watch has just hung up, until it closes.
  private var ending: URLSessionWebSocketTask?

  /// The only frames the watch may send.
  static let fromWatchKinds: Set<CallKind> = [.start, .audio, .mute, .hangup, .ping, .cut]

  /// From the WatchConnectivity delegate (any queue).
  func fromWatch(_ d: Data) {
    q.async { [self] in
      guard let f = CallFrame(d), Self.fromWatchKinds.contains(f.kind) else { return }
      if f.kind == .start { return open(f) }
      guard f.call == call, let task else { return }
      lastWatch = Date()
      // The iPhone's side of the link for the server's log, ahead of the hang-up.
      if f.kind == .hangup { task.send(.data(CallFrame(.ping, call: call, payload: pipe.report).data)) { @Sendable _ in } }
      #if DEBUG
      if f.kind == .audio, let a = ADPCM.decode(f.payload) {
        dbgIn += 1
        if dbgNext >= 0 && Int(a.seq) != dbgNext { dbgOrder += 1 }
        dbgNext = Int(a.seq &+ 1)
      }
      #endif
      task.send(.data(d)) { @Sendable _ in }
      if f.kind == .hangup {
        ending = task
        close(nil)
      }
    }
  }

  private func open(_ start: CallFrame) {
    close(nil)
    pipe.reset()
    call = start.call
    lastWatch = Date()
    Device.ensureCookie()
    var c = URLComponents(url: API.url("/api/voice/watch"), resolvingAgainstBaseURL: true)!
    c.scheme = c.scheme == "https" ? "wss" : "ws"
    var r = URLRequest(url: c.url!)
    if let t = Device.token { r.setValue("Bearer \(t)", forHTTPHeaderField: "Authorization") }
    let t = Self.net.webSocketTask(with: r)
    task = t
    t.resume()
    t.send(.data(start.data)) { @Sendable _ in }
    Task { [weak self, actions] in
      guard let id = await actions.chatSession else { return }
      self?.tell(session: id, call: start.call)
    }
    receive(t)
    holdAwake()
    let w = DispatchSource.makeTimerSource(queue: q)
    w.schedule(deadline: .now() + 2, repeating: 2)
    w.setEventHandler { [weak self] in
      guard let self, self.task != nil else { return }
      if Date().timeIntervalSince(self.lastWatch) > self.quiet {
        self.bye("Uhr still")
      }
    }
    w.resume()
    watchdog = w
    watchLog.notice("call \(start.call) open")
  }

  /// The server learns which session the call asks in: the voice hears from it how the Unter-Sessions stand.
  private func tell(session id: String, call: UInt32) {
    let body = (try? JSONSerialization.data(withJSONObject: ["id": id])) ?? Data()
    q.async { [self] in
      guard self.call == call, let task else { return }
      task.send(.data(CallFrame(.session, call: call, payload: body).data)) { @Sendable _ in }
    }
  }

  private func receive(_ t: URLSessionWebSocketTask) {
    t.receive { @Sendable [weak self] r in
      guard let self else { return }
      self.q.async {
        guard self.task === t else {
          // Hung up right after an order: the server still passes it on as its last word (never half a sentence).
          if self.ending === t, case .success(let m) = r {
            if case .data(let d) = m, let f = CallFrame(d), f.kind == .delegate,
               let text = (try? JSONSerialization.jsonObject(with: f.payload) as? [String: Any])?["text"] as? String {
              let actions = self.actions
              Task.detached { _ = await actions.delegate(text, limit: 0) }
            }
            self.receive(t)
          }
          return
        }
        switch r {
        case .failure(let e):
          watchLog.notice("call socket: \(e.localizedDescription, privacy: .public)")
          self.close("Jeff ist gerade nicht erreichbar.")
        case .success(.data(let d)):
          self.fromServer(d)
          if self.task === t { self.receive(t) }
        case .success:
          self.receive(t)
        }
      }
    }
  }

  private func fromServer(_ d: Data) {
    guard let f = CallFrame(d), f.call == call else { return }
    switch f.kind {
    case .delegate:
      guard let o = try? JSONSerialization.jsonObject(with: f.payload) as? [String: Any], let id = o["id"] as? String else { return }
      let text = o["text"] as? String ?? ""
      let call = self.call
      let actions = self.actions
      asks.append(Task.detached { [weak self] in
        let answer = await actions.delegate(text, at: { [weak self] id in self?.tell(session: id, call: call) })
        guard let self, !Task.isCancelled else { return }
        let body = (try? JSONSerialization.data(withJSONObject: ["id": id, "text": answer])) ?? Data()
        self.q.async {
          guard self.call == call, let task = self.task else { return }
          task.send(.data(CallFrame(.answer, call: call, payload: body).data)) { @Sendable _ in }
        }
      })
    case .state, .voice, .line, .cutAt:
      #if DEBUG
      if f.kind == .voice {
        let now = Date()
        if let l = dbgVoiceAt { let g = now.timeIntervalSince(l); if g < 2 { dbgMaxGap = max(dbgMaxGap, g); if g > 0.25 { dbgGaps += 1 } } }
        dbgVoiceAt = now; dbgVoices += 1
      }
      #endif
      toWatch(d)
    case .ended, .failed:
      toWatch(d)
      close(nil)
    default:
      break
    }
  }

  /// Through a CallPipe: a receipt per message, at most two on the way, the rest bundled (no backlog).
  private lazy var pipe = CallPipe { [weak self] d, done in
    guard let me = self else { return done(false) }
    let s = WCSession.default
    guard s.activationState == .activated, s.isReachable else {
      done(false)
      return me.watchGone()
    }
    s.sendMessageData(d, replyHandler: { @Sendable _ in done(true) }, errorHandler: { @Sendable e in
      done(false)
      if (e as? WCError)?.code == .notReachable { me.watchGone() }
    })
  }

  private func toWatch(_ d: Data) {
    guard let f = CallFrame(d) else { return }
    pipe.push(f)
  }

  /// The watch app is gone (closed, arm down long enough to suspend it): nobody to talk to.
  private func watchGone() {
    let call = self.call
    q.async { [self] in
      guard self.call == call else { return }
      bye("Uhr weg")
    }
  }

  /// The relay hangs up on its own (on `q`): the server hears who and why (a code, for its log).
  private func bye(_ why: String) {
    guard let task else { return }
    let body = (try? JSONSerialization.data(withJSONObject: ["by": "iphone", "why": why], options: .sortedKeys)) ?? Data()
    task.send(.data(CallFrame(.hangup, call: call, payload: body).data)) { @Sendable _ in }
    close(nil)
  }

  /// Ends the relay's side. `failed`: the watch is told why (the server could not be reached).
  private func close(_ failed: String?) {
    guard let t = task else { return }
    if let failed { toWatchQuietly(CallFrame(.failed, call: call, text: failed).data) }
    task = nil
    watchdog?.cancel(); watchdog = nil
    asks.forEach { $0.cancel() }; asks = []
    // A moment for a last frame (the hang-up) to leave.
    q.asyncAfter(deadline: .now() + 0.5) { t.cancel(with: .normalClosure, reason: nil) }
    letSleep()
    #if DEBUG
    watchLog.notice("call \(self.call) relay: \(self.dbgIn) audio frames from the watch, \(self.dbgOrder) out of order")
    watchLog.notice("call \(self.call) relay: \(self.dbgVoices) voice frames from the server, gaps over 250 ms: \(self.dbgGaps), longest \(Int(self.dbgMaxGap * 1000)) ms; to the watch \(self.pipe.stats.messages) messages (round trip \(self.pipe.stats.medianTrip) ms), \(self.pipe.stats.dropped) frames dropped")
    dbgIn = 0; dbgOrder = 0; dbgNext = -1; dbgVoices = 0; dbgGaps = 0; dbgMaxGap = 0; dbgVoiceAt = nil
    #endif
    watchLog.notice("call \(self.call) closed")
  }

  private func toWatchQuietly(_ d: Data) {
    let s = WCSession.default
    guard s.activationState == .activated, s.isReachable else { return }
    s.sendMessageData(d, replyHandler: nil, errorHandler: { @Sendable _ in })
  }

  /// Woken by the watch in the background: the system lets the app run while the call's messages keep coming;
  /// a background task covers the gaps (Jeff thinking, Alex silent). Out of time: the call is hung up cleanly.
  private func holdAwake() {
    let call = self.call
    let me = self
    DispatchQueue.main.async {
      MainActor.assumeIsolated {
        Awake.hold {
          me.q.async {
            guard me.call == call else { return }
            me.bye("Hintergrundzeit um")
          }
        }
      }
    }
  }

  private func letSleep() {
    DispatchQueue.main.async { MainActor.assumeIsolated { Awake.release() } }
  }
}

/// The relay's background task, on the main thread (in order: both go through the main queue).
@MainActor private enum Awake {
  static var id: UIBackgroundTaskIdentifier = .invalid
  static func hold(expired: @escaping @Sendable () -> Void) {
    release()
    AudioUse.shared.watch = true
    id = UIApplication.shared.beginBackgroundTask(withName: "watch-call") {
      expired()
      release()
    }
  }
  static func release() {
    AudioUse.shared.watch = false
    guard id != .invalid else { return }
    UIApplication.shared.endBackgroundTask(id)
    id = .invalid
  }
}
