// The Mac's end of the stream. It listens on this Mac's Tailscale address only, answers only paired devices, and shows the screen
// to one of them at a time. What it needs from the Mac (the pictures, the pointer and keys) comes from outside, so the whole of it
// runs in a test without any permission. It logs nothing.
#if canImport(Jeff) // in the app's own tests (ios/JeffTests)
@testable import Jeff
#endif
import CoreGraphics
import CoreVideo
import CryptoKit
import Foundation
import Network

/// Where the pictures come from (ScreenSource, or made-up ones in the test).
protocol PictureSource: AnyObject, Sendable {
  var screens: [StreamScreen] { get }
  /// Shows a part of a screen at this size from now on. `picture` on any thread, with the part it shows.
  func show(_ screen: UInt32, part: CGRect, size: CGSize, picture: @escaping @Sendable (CVPixelBuffer, CGRect) -> Void)
  func stop()
  /// The pointer's shape, when it changed since the last call for this viewer.
  func cursor(fresh: Bool) -> FromMac?
}
/// Pointer and keys (Hands, or a list in the test).
protocol Hand: AnyObject, Sendable {
  func pointer(_ screen: UInt32, _ p: CGPoint, buttons: UInt8)
  func scroll(_ screen: UInt32, _ p: CGPoint, dx: Int, dy: Int, phase: UInt8, momentum: UInt8)
  func key(_ keysym: UInt32, down: Bool)
  /// Lets go of whatever is still held.
  func letGo()
}

final class StreamServer: @unchecked Sendable {
  /// What the menu bar and the window show.
  struct Status: Equatable, Sendable {
    var address: String?
    var watching: String?
    /// The digits, once a device asks to be paired; `asks` while the window is open for one.
    var asks = false, code: String?
    var pairedNow: String?
    var pairFailed = false
  }
  enum Ability: Sendable { case ready, locked, notAllowed }

  private let q = DispatchQueue(label: "dev.mosesgdev.jeff.screen", qos: .userInteractive)
  private let book: DeviceBook, source: PictureSource, hand: Hand
  private let ability: @Sendable () -> Ability
  private let onStatus: @Sendable (Status) -> Void
  private let port: UInt16
  private var status = Status() { didSet { if status != oldValue { onStatus(status) } } }
  private var listener: NWListener?
  private var timer: DispatchSourceTimer?
  private var guests: [ObjectIdentifier: NWConnection] = [:]
  private var viewer: Viewer?
  private var pairing: Pairing?
  private var asksUntil: TimeInterval = 0
  private var tick = 0
  #if DEBUG
  var local: String?
  var rate: Double { q.sync { viewer?.pace.rate ?? 0 } }
  #endif

  init(book: DeviceBook, source: PictureSource, hand: Hand, port: UInt16 = StreamWire.port, ability: @escaping @Sendable () -> Ability, onStatus: @escaping @Sendable (Status) -> Void) {
    self.book = book; self.source = source; self.hand = hand; self.port = port; self.ability = ability; self.onStatus = onStatus
  }

  private static var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

  func start() {
    q.async { [self] in
      guard timer == nil else { return }
      let t = DispatchSource.makeTimerSource(queue: q)
      t.schedule(deadline: .now(), repeating: .milliseconds(15), leeway: .milliseconds(2))
      t.setEventHandler { [weak self] in self?.beat() }
      timer = t; quiet = false
      t.resume()
    }
  }
  private var quiet = true

  /// Often while somebody watches, else once a second: nothing to do costs next to nothing.
  private func beat() {
    let busy = viewer != nil
    if busy == quiet { quiet = !busy; timer?.schedule(deadline: .now(), repeating: .milliseconds(busy ? 15 : 1_000), leeway: .milliseconds(busy ? 2 : 200)) }
    tick += 1
    if !busy || tick % 66 == 0 { listen(); if status.asks, Self.now > asksUntil { stopPairing() } }
    if let viewer { step(viewer) }
  }

  // MARK: Listening

  private var ownAddress: String? {
    #if DEBUG
    if let local { return local }
    #endif
    return Tailnet.own()
  }

  /// Only on the Tailscale address, and again when that changes. Without one it does not listen at all.
  private func listen() {
    let a = ownAddress
    guard a != status.address || (a != nil && listener == nil) else { return }
    listener?.cancel(); listener = nil; status.address = nil
    guard let a, let p = NWEndpoint.Port(rawValue: port) else { return }
    let params = SecureLine.tcp()
    params.requiredLocalEndpoint = .hostPort(host: NWEndpoint.Host(a), port: p)
    params.allowLocalEndpointReuse = true
    guard let l = try? NWListener(using: params) else { return }
    l.newConnectionLimit = 32
    l.newConnectionHandler = { [weak self] c in self?.greet(c); self?.listener?.newConnectionLimit = 32 }
    l.stateUpdateHandler = { [weak self, weak l] s in
      guard let self, let l, self.listener === l else { return }
      switch s {
      case .ready: self.status.address = a
      case .failed, .cancelled: l.cancel(); self.listener = nil; self.status.address = nil
      default: break
      }
    }
    listener = l
    l.start(queue: q)
  }

  static func text(_ e: NWEndpoint?) -> String? {
    guard case .hostPort(let h, _)? = e else { return nil }
    switch h {
    case .ipv4(let a): return "\(a)"
    case .ipv6(let a): return "\(a)"
    default: return nil
    }
  }

  private func greet(_ c: NWConnection) {
    // Strangers cannot keep the door busy: few at a time, no more than two from one address, and each only for a moment.
    let from = Self.text(c.endpoint)
    #if DEBUG
    let two = local == nil
    #else
    let two = true
    #endif
    guard guests.count < 12, !two || guests.values.filter({ Self.text($0.endpoint) == from }).count < 2 else { return c.cancel() }
    let id = ObjectIdentifier(c)
    guests[id] = c
    let line = SecureLine(c, starts: false)
    q.asyncAfter(deadline: .now() + 10) { [weak self] in if let self, let c = self.guests.removeValue(forKey: id) { c.cancel() } }
    let me = book.me
    c.stateUpdateHandler = { [weak self] s in
      switch s {
      case .ready:
        // The connection as it really came about, not only the address it was asked on.
        guard Tailnet.allows(remote: Self.text(c.currentPath?.remoteEndpoint), local: Self.text(c.currentPath?.localEndpoint)) else { return c.cancel() }
        guard let self else { return c.cancel() }
        c.stateUpdateHandler = { s in if case .failed = s { c.cancel() } }
        Task.detached { [weak self] in
          do {
            let them = try await line.greet(me)
            guard let self else { return c.cancel() }
            await self.admit(line, them)
          } catch { c.cancel() }
          let back = self; back?.q.async { back?.guests[id] = nil }
        }
      case .failed: c.cancel(); self?.guests[id] = nil
      default: break
      }
    }
    c.start(queue: q)
  }

  private func on<T: Sendable>(_ act: @escaping @Sendable () -> T) async -> T { await withCheckedContinuation { c in q.async { c.resume(returning: act()) } } }

  private func admit(_ line: SecureLine, _ them: Data) async {
    let id = ObjectIdentifier(line.connection)
    if let d = book.devices.first(where: { $0.key == them }) {
      let v = Viewer(line, d)
      await on { self.guests[id] = nil; self.take(v) }
      while let m = try? await line.next(), let said = try? FromDevice(m) { await on { self.heard(said, v) } }
      await on { self.drop(v) }
    } else if await on({ self.status.asks && self.pairing == nil && Self.now < self.asksUntil }) {
      await pair(line, them, id)
    } else {
      line.send(FromMac.state(.unknownDevice, []).data)
      try? await Task.sleep(for: .seconds(1))
    }
    line.connection.cancel()
  }

  // MARK: Pairing

  private final class Pairing: @unchecked Sendable { let line: SecureLine; let them: Data; var name: String?; var yes = false; init(_ l: SecureLine, _ t: Data) { line = l; them = t } }

  /// He opened the window for a new device: for three minutes, for one.
  func openPairing() { q.async { self.stopPairing(); self.asksUntil = Self.now + 180; self.status.pairedNow = nil; self.status.pairFailed = false; self.status.asks = true } }
  func closePairing() { q.async { self.stopPairing() } }
  /// He compared the digits on both screens. Only a click on this Mac gets here.
  func confirmPairing() { q.async { self.pairing?.yes = true; self.finishPairing() } }

  private func stopPairing() {
    if let p = pairing { p.line.send(FromMac.paired(false).data); let c = p.line.connection; q.asyncAfter(deadline: .now() + 0.3) { c.cancel() } }
    pairing = nil; status.asks = false; status.code = nil
  }

  private func pair(_ line: SecureLine, _ them: Data, _ id: ObjectIdentifier) async {
    let p = Pairing(line, them)
    guard await on({ if self.pairing != nil || !self.status.asks { return false }; self.pairing = p; self.guests[id] = nil; return true }) else { return }
    let mine = PairCode.nonce()
    line.send(FromMac.state(.pairing, []).data)
    line.send(FromMac.commitment(PairCode.commitment(mine)).data)
    if case .number(let theirs)? = try? FromDevice(await line.next()) {
      line.send(FromMac.reveal(mine).data)
      let code = PairCode.digits(line.transcript, device: theirs, mac: mine)
      await on { if self.pairing === p { self.status.code = code } }
      while let m = try? await line.next(), let said = try? FromDevice(m) {
        if case .confirm(let name) = said { await on { p.name = String(name.filter { !$0.isNewline }.prefix(40)); self.finishPairing() } }
      }
    }
    // It went away, or said something else: the window is closed with it, so a guess costs a new click on the Mac.
    await on { if self.pairing === p { self.pairing = nil; self.status.asks = false; self.status.code = nil; self.status.pairFailed = true } }
  }

  private func finishPairing() {
    guard let p = pairing, p.yes, let name = p.name else { return }
    let ok = book.add(PairedDevice(key: p.them, name: name.isEmpty ? "Gerät" : name, since: Date()))
    p.line.send(FromMac.paired(ok).data)
    pairing = nil; status.asks = false; status.code = nil
    status.pairedNow = ok ? name : nil; status.pairFailed = !ok
    let c = p.line.connection
    q.asyncAfter(deadline: .now() + 1) { c.cancel() }
  }

  /// Out at once, also in the middle of a stream.
  func remove(_ key: Data) { q.async { self.book.remove(key); if let v = self.viewer, v.device.key == key { self.end(v, .stopped) } } }
  func stopWatching() { q.async { if let v = self.viewer { self.end(v, .stopped) } } }
  /// The pictures stopped by themselves: the device goes back to Screen Sharing.
  func giveUp() { q.async { if let v = self.viewer { v.line.connection.cancel(); self.drop(v) } } }
  func shutDown() { q.sync { if let v = viewer { end(v, .stopped) }; stopPairing(); listener?.cancel(); listener = nil; timer?.cancel(); timer = nil } }

  // MARK: The one who watches

  private final class Viewer: @unchecked Sendable {
    let line: SecureLine, device: PairedDevice
    var pace = StreamPace()
    var said: Ability?
    var screens: [StreamScreen] = []
    var look: (screen: UInt32, part: CGRect, glass: CGSize)?
    /// What the source was last asked for, and what the device was last told.
    var shown: (screen: UInt32, part: CGRect, size: CGSize)?, format: StreamFormat?
    var encoder: Encoder?, encoding = false, wantsKey = true
    var latest: (p: CVPixelBuffer, part: CGRect)?, fresh = false, again = 0
    var id: UInt32 = 0, last: TimeInterval = 0, sizedAt: TimeInterval = 0
    init(_ l: SecureLine, _ d: PairedDevice) { line = l; device = d }
  }

  private func take(_ v: Viewer) {
    if let old = viewer { end(old, .replaced) }
    viewer = v; status.watching = v.device.name
    step(v); beat()
  }

  private func end(_ v: Viewer, _ s: FromMac.State) {
    v.line.send(FromMac.state(s, []).data)
    let c = v.line.connection
    q.asyncAfter(deadline: .now() + 0.5) { c.cancel() }
    drop(v)
  }

  private func drop(_ v: Viewer) {
    guard viewer === v else { return }
    viewer = nil; status.watching = nil
    source.stop(); hand.letGo()
  }

  private func heard(_ m: FromDevice, _ v: Viewer) {
    guard viewer === v else { return }
    let t = Self.now
    switch m {
    case .got(let id): _ = v.pace.answered(id, at: t); pump(v, t)
    case .ping(let n): v.line.send(FromMac.pong(n).data)
    case .wholePicture: v.wantsKey = true; v.fresh = true
    case .look(let s, let part, let w, let h): v.look = (s, part, CGSize(width: w, height: h)); aim(v, t)
    case .number, .confirm: break
    default:
      // Never at the lock screen, never before both permissions are there.
      guard v.said == .ready, ability() == .ready else { return }
      switch m {
      case .pointer(let s, let x, let y, let b): hand.pointer(s, CGPoint(x: CGFloat(x), y: CGFloat(y)), buttons: b)
      case .scroll(let s, let x, let y, let dx, let dy, let p, let m): hand.scroll(s, CGPoint(x: CGFloat(x), y: CGFloat(y)), dx: Int(dx), dy: Int(dy), phase: p, momentum: m)
      case .key(let k, let down): hand.key(k, down: down)
      default: break
      }
    }
  }

  /// Which part, how large: what is on the glass with some room around it, as fine as the way allows.
  private func aim(_ v: Viewer, _ t: TimeInterval) {
    guard v.said == .ready, let l = v.look, let s = v.screens.first(where: { $0.id == l.screen }) else { return }
    let part = Self.part(l.part, of: s, now: v.shown?.screen == s.id ? v.shown?.part : nil)
    let glass = CGSize(width: l.glass.width * part.width / max(l.part.width, 1), height: l.glass.height * part.height / max(l.part.height, 1))
    let same = v.shown?.screen == s.id && v.shown?.part == part
    let size = StreamPace.size(part: part.size, glass: glass, rate: v.pace.rate, now: same ? v.shown?.size : nil)
    guard !same || size != v.shown?.size else { return }
    // Another size only because of the rate: seldom, each one costs a whole picture.
    if same, t - v.sizedAt < 4 { return }
    v.sizedAt = t
    v.shown = (s.id, part, size); v.latest = nil; v.fresh = false
    source.show(s.id, part: part, size: size) { [weak self, weak v] p, of in
      nonisolated(unsafe) let p = p
      let back = self, v = v
      back?.q.async {
        guard let self = back, let v, self.viewer === v, let now = v.shown, now.screen == s.id, now.part == of else { return }
        v.latest = (p, of); v.fresh = true; v.again = 0
        self.pump(v, Self.now)
      }
    }
  }

  static func part(_ seen: CGRect, of s: StreamScreen, now: CGRect?) -> CGRect {
    let all = CGRect(x: 0, y: 0, width: s.width, height: s.height), seen = seen.intersection(all)
    guard !seen.isEmpty, seen.width * seen.height < all.width * all.height * 0.7 else { return all }
    if let now, now != all, now.contains(seen), now.width * now.height <= seen.width * seen.height * 3 { return now }
    let g: CGFloat = 64, w = seen.insetBy(dx: -seen.width * 0.15, dy: -seen.height * 0.15)
    let x0 = (w.minX / g).rounded(.down) * g, y0 = (w.minY / g).rounded(.down) * g
    return CGRect(x: x0, y: y0, width: (w.maxX / g).rounded(.up) * g - x0, height: (w.maxY / g).rounded(.up) * g - y0).intersection(all)
  }

  private func step(_ v: Viewer) {
    let t = Self.now
    if tick % 16 == 0 || v.said == nil {
      let can = ability(), screens = can == .ready ? source.screens : []
      if can != v.said || screens != v.screens {
        if can != .ready || v.said != .ready { source.stop(); hand.letGo(); v.shown = nil; v.latest = nil; v.format = nil; v.encoder = nil; v.wantsKey = true }
        // A screen came, went or changed its size: what was shown may be another one now.
        if let s = v.shown, !screens.contains(where: { $0.id == s.screen && v.screens.contains($0) }) { source.stop(); v.shown = nil; v.latest = nil }
        let first = v.said != .ready
        v.said = can; v.screens = screens
        v.line.send(FromMac.state(can == .ready ? .ready : can == .locked ? .locked : .notAllowed, screens).data)
        if can == .ready, first, let c = source.cursor(fresh: true) { v.line.send(c.data) }
      }
      // The device says something every second. Silence means it is gone, and nobody should be watching then.
      if t - v.line.lastHeard > 12 { v.line.connection.cancel(); return drop(v) }
    }
    guard v.said == .ready else { return }
    if tick % 6 == 0, let c = source.cursor(fresh: false) { v.line.send(c.data) }
    if tick % 16 == 0 { aim(v, t) }
    pump(v, t)
  }

  /// One picture at a time, the newest, and only when the way has room. When nothing moves, the last one again until it is sharp.
  private func pump(_ v: Viewer, _ t: TimeInterval) {
    guard !v.encoding, let l = v.latest, let shown = v.shown, v.pace.mayMake(at: t) else { return }
    let gap = v.pace.rate > 8_000_000 ? 1.0 / 62 : 1.0 / 31
    if v.fresh || v.wantsKey { guard t - v.last >= gap * 0.9 else { return } } else {
      // After a rush the encoder pays its debt with nearly empty pictures first, so small ones do not mean it is sharp.
      guard v.again < 160, t - v.last > 0.06 else { return }
      v.again += 1
    }
    let w = CVPixelBufferGetWidth(l.p), h = CVPixelBufferGetHeight(l.p)
    if v.encoder?.width != w || v.encoder?.height != h { v.encoder = Encoder(width: w, height: h, rate: v.pace.rate); v.wantsKey = true }
    // Not made: the device then goes to Screen Sharing by itself.
    guard let e = v.encoder else { v.line.connection.cancel(); return drop(v) }
    // Standing still there is time for larger steps to the sharp picture; `mayMake` keeps the way free all the same.
    e.aim(v.pace.rate * (v.fresh || v.wantsKey || v.again < 3 ? 1 : 3))
    let key = v.wantsKey, part = l.part, moved = v.fresh
    v.encoding = true; v.fresh = false; v.last = t
    e.encode(l.p, key: key) { [weak self, weak v] f in
      let back = self, v = v
      back?.q.async {
        guard let self = back, let v, self.viewer === v else { return }
        v.encoding = false
        // Asked for again while this one was made, or the encoder was replaced: it no longer fits what the device has.
        guard v.encoder === e else { return }
        guard let f else {
          // Left out to stay near the rate. Its budget grows with every picture it is given, so the next try comes soon.
          if key { v.wantsKey = true }
          v.fresh = v.fresh || moved; v.last = t - gap * 0.7
          return
        }
        if f.key { v.wantsKey = false }
        let format = StreamFormat(hevc: f.hevc, width: w, height: h, screen: shown.screen, part: part, sets: f.sets)
        if v.format != format { v.format = format; v.line.send(FromMac.format(format).data) }
        v.id &+= 1
        let m = FromMac.frame(id: v.id, key: f.key, data: f.data).data
        guard m.count + 16 <= StreamWire.mostFromMac else { v.line.connection.cancel(); return self.drop(v) }
        v.line.send(m)
        v.pace.sent(v.id, bytes: m.count + 20, at: Self.now)
        self.pump(v, Self.now)
      }
    }
  }
}
