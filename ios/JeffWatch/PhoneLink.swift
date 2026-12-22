// The watch's only way to Jeff: a typed request to the iPhone over WatchConnectivity (Shared/Watch/WatchLink.swift).
// The iPhone calls the server and answers. Nothing here retries a write by itself. A voice call's frames come and go
// beside it (Call/CallModel.swift).
import Foundation
import WatchConnectivity
import os

let watchLog = Logger(subsystem: "dev.mosesgdev.jeff.watchkitapp", category: "link")

@MainActor @Observable
final class PhoneLink: NSObject, WCSessionDelegate {
  static let shared = PhoneLink()
  /// The iPhone can be reached right now (the system's word; the iPhone app need not run).
  var reachable = false
  /// The face bit the iPhone last sent (application context or complication transfer).
  var face: FaceStore.Face?
  /// Called when the iPhone comes back (reload).
  var onReachable: (() -> Void)?

  func activate() {
    guard WCSession.isSupported() else { return }
    let s = WCSession.default
    s.delegate = self
    s.activate()
  }

  /// One request, its reply. A transport failure before the iPhone could have acted is `failed` (safe to try again);
  /// a lost or late reply to a write is `unclear` (it may have happened).
  func send(_ r: WatchRequest) async -> WatchReply {
    #if DEBUG
    if let demo = WatchDemo.reply(r) { return demo }
    #endif
    let s = WCSession.default
    guard WCSession.isSupported(), s.activationState == .activated else { return .failed(Self.away) }
    guard s.isReachable else { return .failed(Self.away) }
    return await Self.transmit(WatchWire.encode(r), writes: r.writes)
  }

  /// WatchConnectivity calls its handlers on its own queue: nothing here may be tied to the main actor.
  nonisolated private static func transmit(_ data: Data, writes: Bool) async -> WatchReply {
    await withCheckedContinuation { (c: CheckedContinuation<WatchReply, Never>) in
      let once = Once(c)
      WCSession.default.sendMessageData(data, replyHandler: { @Sendable d in
        once.resume(WatchWire.reply(d) ?? .failed("Das iPhone hat unverständlich geantwortet. Jeff auf dem iPhone aktualisieren."))
      }, errorHandler: { @Sendable e in
        let code = (e as? WCError)?.code
        let before: Set<WCError.Code> = [.notReachable, .sessionNotActivated, .deviceNotPaired, .companionAppNotInstalled, .sessionMissingDelegate, .payloadTooLarge, .payloadUnsupportedTypes]
        if let code, before.contains(code) { once.resume(.failed(away)) }
        else { once.resume(writes ? .unclear("Keine Antwort vom iPhone. Unklar, ob es angekommen ist.") : .failed(away)) }
      })
    }
  }

  nonisolated static let away = "iPhone nicht erreichbar."

  // MARK: WCSessionDelegate (called off the main thread)

  nonisolated func session(_ s: WCSession, activationDidCompleteWith _: WCSessionActivationState, error _: Error?) {
    let ok = s.isReachable
    let ctx = WatchWire.face(s.receivedApplicationContext)
    Task { @MainActor in
      self.reachable = ok
      if let ctx { self.apply(FaceStore.Face(need: ctx.need, at: ctx.at)) }
      if ok { self.onReachable?() }
    }
  }

  nonisolated func sessionReachabilityDidChange(_ s: WCSession) {
    let ok = s.isReachable
    Task { @MainActor in
      let was = self.reachable
      self.reachable = ok
      if !ok, CallModel.shared.phase.live { CallModel.shared.fail(Self.away, tell: false, why: "iPhone weg (Erreichbarkeit)") }
      if ok && !was { self.onReachable?() }
    }
  }

  nonisolated func session(_: WCSession, didReceiveApplicationContext ctx: [String: Any]) {
    guard let f = WatchWire.face(ctx) else { return }
    Task { @MainActor in self.apply(FaceStore.Face(need: f.need, at: f.at)) }
  }

  /// The complication transfer (it wakes the app in the background to redraw the complication).
  nonisolated func session(_: WCSession, didReceiveUserInfo info: [String: Any]) {
    guard let f = WatchWire.face(info) else { return }
    Task { @MainActor in self.apply(FaceStore.Face(need: f.need, at: f.at)) }
  }

  /// A voice call's frames (CallInbox). The reply is the receipt the iPhone's CallPipe waits for.
  nonisolated func session(_: WCSession, didReceiveMessageData data: Data, replyHandler: @escaping (Data) -> Void) {
    replyHandler(Data())
    CallBatch.frames(data).forEach(CallInbox.take)
  }
  nonisolated func session(_: WCSession, didReceiveMessageData data: Data) {
    CallBatch.frames(data).forEach(CallInbox.take)
  }

  func apply(_ f: FaceStore.Face) {
    face = f
    if FaceStore.save(f) { Complication.reload() }
  }
}

/// A continuation resumed once (WatchConnectivity calls exactly one handler, this makes sure).
private final class Once: @unchecked Sendable {
  private var c: CheckedContinuation<WatchReply, Never>?
  private let lock = NSLock()
  init(_ c: CheckedContinuation<WatchReply, Never>) { self.c = c }
  func resume(_ r: WatchReply) {
    lock.lock(); let k = c; c = nil; lock.unlock()
    k?.resume(returning: r)
  }
}
