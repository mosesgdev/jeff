// This device's end of the stream from "Jeff Bildschirm" on the Mac (screen/). It talks to the one Mac whose key it knows, or pairs
// with a new one. When the way stalls it says so and ends; RemoteSession then goes back to Screen Sharing.
import CoreGraphics
import Foundation
import Network

/// What both ways to the Mac take from the canvas and the keyboard.
protocol RemoteWire: AnyObject, Sendable {
  func sendPointer(x: UInt16, y: UInt16, buttons: UInt8)
  func sendScroll(_ s: RemoteScroll, x: UInt16, y: UInt16)
  func sendKey(_ keysym: UInt32, down: Bool)
  func refresh()
}

final class StreamClient: RemoteWire, @unchecked Sendable {
  enum End: Error, Equatable, Sendable {
    /// Nothing listens there: the program is not running.
    case notRunning
    case outside
    /// Somebody else's key where the paired Mac should be. Nothing was sent.
    case otherMac
    case stalled, lost, broken
  }
  enum Event: Sendable {
    case state(FromMac.State, [StreamScreen])
    /// The digits to compare.
    case code(String)
    /// The Mac's key, once both sides said yes.
    case paired(mac: Data)
    case ended(End)
  }
  struct Picture: @unchecked Sendable { let image: CGImage; let screen: UInt32; let part: CGRect }

  private let connection: NWConnection, line: SecureLine
  private let key: NoiseXX.Private, mac: Data?
  private let onEvent: @MainActor @Sendable (Event) -> Void
  private let onPicture: @MainActor @Sendable (Picture) -> Void
  private let onCursor: @MainActor @Sendable (RemoteCursor) -> Void
  private let onReading: @MainActor @Sendable (RemoteReading) -> Void
  private let lock = NSLock()
  private var work: Task<Void, Never>?
  private var over = false
  // Under the lock.
  private var ready = false, screen: UInt32 = 0, screens: [StreamScreen] = []
  private var next: Picture?, posting = false
  private var pings: [UInt32: TimeInterval] = [:], delay: TimeInterval?
  private var shown = 0, format: StreamFormat?
  /// Silence longer than this is a stuck way: the Mac answers every second.
  private let patience: TimeInterval

  /// `mac` is the paired Mac's key; nil pairs with a new one.
  init(address: String, port: UInt16 = StreamWire.port, key: NoiseXX.Private, mac: Data?, patience: TimeInterval = 5,
       onEvent: @escaping @MainActor @Sendable (Event) -> Void, onPicture: @escaping @MainActor @Sendable (Picture) -> Void,
       onCursor: @escaping @MainActor @Sendable (RemoteCursor) -> Void, onReading: @escaping @MainActor @Sendable (RemoteReading) -> Void) {
    connection = NWConnection(host: NWEndpoint.Host(address), port: NWEndpoint.Port(rawValue: port)!, using: SecureLine.tcp())
    line = SecureLine(connection, starts: true)
    self.key = key; self.mac = mac; self.patience = patience
    self.onEvent = onEvent; self.onPicture = onPicture; self.onCursor = onCursor; self.onReading = onReading
  }

  private static var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

  func start() {
    work = Task.detached(priority: .userInitiated) { [self] in
      var end = End.lost
      do { try await run() } catch let e as End { end = e } catch is SecureLine.Fault { end = .lost } catch { end = .broken }
      connection.cancel()
      let e = end, told = lock.withLock { () -> Bool in defer { over = true }; return over }
      if !told { await onEvent(.ended(e)) }
    }
  }

  /// Quietly: nothing is told any more.
  func stop() { lock.withLock { over = true }; work?.cancel(); connection.cancel() }

  private func run() async throws {
    try await open()
    guard Tailnet.allows(remote: Self.text(connection.currentPath?.remoteEndpoint), local: Self.text(connection.currentPath?.localEndpoint)) else { throw End.outside }
    let hurry = Task { [connection] in try await Task.sleep(for: .seconds(8)); connection.cancel() }
    defer { hurry.cancel() }
    let them = try await line.greet(key)
    hurry.cancel()
    if let mac { guard them == mac else { throw End.otherMac } }
    let watch = Task { try await self.watch() }
    defer { watch.cancel() }
    do { if mac == nil { try await pair(them) } else { try await follow() } } catch {
      if lock.withLock({ quiet }) { throw End.stalled }
      throw error
    }
  }
  private var quiet = false

  private func open() async throws {
    let once = Once()
    let hurry = Task { [connection] in try await Task.sleep(for: .seconds(6)); connection.cancel() }
    defer { hurry.cancel() }
    try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
      connection.stateUpdateHandler = { s in
        switch s {
        case .ready: if once.first { c.resume() }
        case .waiting(let e), .failed(let e):
          let refused = if case .posix(.ECONNREFUSED) = e { true } else { false }
          if once.first { c.resume(throwing: refused ? End.notRunning : End.lost) }
          self.connection.cancel()
        case .cancelled: if once.first { c.resume(throwing: End.lost) }
        default: break
        }
      }
      connection.start(queue: .global(qos: .userInteractive))
    }
  }
  private final class Once: @unchecked Sendable { private let l = NSLock(); private var done = false; var first: Bool { l.withLock { defer { done = true }; return !done } } }

  static func text(_ e: NWEndpoint?) -> String? {
    guard case .hostPort(let h, _)? = e else { return nil }
    switch h {
    case .ipv4(let a): return "\(a)"
    case .ipv6(let a): return "\(a)"
    default: return nil
    }
  }

  /// Once a second: a question, the numbers, and whether anything still comes.
  private func watch() async throws {
    var n: UInt32 = 0, before = line.received
    while true {
      try await Task.sleep(for: .seconds(1))
      let t = Self.now
      if mac != nil {
        if t - line.lastHeard > patience { lock.withLock { quiet = true }; connection.cancel(); return }
        n += 1
        lock.withLock { pings[n] = t }
        line.send(FromDevice.ping(n).data)
      }
      let all = line.received, r = lock.withLock { () -> RemoteReading in
        defer { shown = 0 }
        let s = screens.first { $0.id == screen }
        let coded = format.map { CGSize(width: $0.width, height: $0.height) } ?? .zero
        return RemoteReading(delay: delay, bytes: Double(all - before), pictures: Double(shown), sent: coded, whole: format?.part.size ?? s.map { CGSize(width: $0.width, height: $0.height) } ?? .zero)
      }
      before = all
      await onReading(r)
    }
  }

  // MARK: Pairing

  private func pair(_ them: Data) async throws {
    let mine = PairCode.nonce()
    var promised: Data?
    while true {
      switch try FromMac(await line.next()) {
      case .state(let s, let list):
        await tell(.state(s, list))
        guard s == .pairing else { return }
      case .commitment(let c) where promised == nil: promised = c; line.send(FromDevice.number(mine).data)
      case .reveal(let r):
        // The Mac's number has to be the one it promised before it saw this device's.
        guard let promised, PairCode.commitment(r) == promised else { throw End.broken }
        await tell(.code(PairCode.digits(line.transcript, device: mine, mac: r)))
      case .paired(let ok):
        // Only what he confirmed here counts, whatever the other side says.
        guard ok, lock.withLock({ confirmed }) else { return await tell(.state(.unknownDevice, [])) }
        lock.withLock { over = true }
        await onEvent(.paired(mac: them))
        return
      default: throw End.broken
      }
    }
  }
  private var confirmed = false
  func confirm(name: String) { lock.withLock { confirmed = true }; line.send(FromDevice.confirm(name: name).data) }

  private func tell(_ e: Event) async { if !lock.withLock({ over }) { await onEvent(e) } }

  // MARK: Pictures

  private func follow() async throws {
    let decoder = StreamDecoder()
    var format: StreamFormat?, waits = true, missed = 0
    while true {
      switch try FromMac(await line.next()) {
      case .state(let s, let list):
        lock.withLock { ready = s == .ready; screens = list }
        await tell(.state(s, list))
      case .format(let f):
        if f.sets != format?.sets || f.width != format?.width || f.height != format?.height { waits = true }
        format = f
        lock.withLock { self.format = f }
      case .frame(let id, let key, let data):
        line.send(FromDevice.got(id).data)
        guard let format else { throw End.broken }
        if waits, !key { continue }
        do {
          try decoder.use(format)
          let i = try decoder.picture(data)
          waits = false; missed = 0
          post(Picture(image: i, screen: format.screen, part: format.part))
        } catch {
          // Once more from a whole picture; if that does not help either, this is not the way.
          missed += 1; waits = true
          guard missed < 4 else { throw End.broken }
          line.send(FromDevice.wholePicture.data)
        }
      case .cursor(let w, let h, let x, let y, let rgba):
        let c = RemoteCursor(image: Self.image(rgba, w, h), hotspot: CGPoint(x: x, y: y), size: CGSize(width: w, height: h))
        await onCursor(c)
      case .pong(let n): lock.withLock { if let t = pings.removeValue(forKey: n) { delay = Self.now - t; pings = pings.filter { $0.key > n } } }
      default: throw End.broken
      }
    }
  }

  private static func image(_ d: Data, _ w: Int, _ h: Int) -> CGImage? {
    guard w > 0, h > 0, d.count == w * h * 4, let p = CGDataProvider(data: d as CFData) else { return nil }
    return CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue), provider: p, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
  }

  /// The newest picture only: if the main thread was busy, the ones before it are not worth showing.
  private func post(_ p: Picture) {
    let go = lock.withLock { () -> Bool in next = p; shown += 1; defer { posting = true }; return !posting }
    guard go else { return }
    Task { @MainActor in
      let (p, gone) = lock.withLock { () -> (Picture?, Bool) in defer { next = nil; posting = false }; return (next, over) }
      if let p, !gone { onPicture(p) }
    }
  }

  // MARK: What this device says

  func look(screen s: UInt32, part: CGRect, glass: CGSize) {
    lock.withLock { screen = s }
    guard part.width >= 1, part.height >= 1 else { return }
    line.send(FromDevice.look(screen: s, part: part, glassWidth: max(1, Int(min(glass.width, 16_000))), glassHeight: max(1, Int(min(glass.height, 16_000)))).data)
  }
  private var target: UInt32? { lock.withLock { ready ? screen : nil } }
  func sendPointer(x: UInt16, y: UInt16, buttons: UInt8) { if let s = target { line.send(FromDevice.pointer(screen: s, x: Float(x), y: Float(y), buttons: buttons).data) } }
  func sendScroll(_ r: RemoteScroll, x: UInt16, y: UInt16) {
    guard let s = target else { return }
    line.send(FromDevice.scroll(screen: s, x: Float(x), y: Float(y), dx: Int16(clamping: r.x), dy: Int16(clamping: r.y), phase: UInt8(r.phase.rawValue), momentum: UInt8(r.momentum.rawValue)).data)
  }
  func sendKey(_ keysym: UInt32, down: Bool) { if target != nil { line.send(FromDevice.key(keysym, down: down).data) } }
  func refresh() { line.send(FromDevice.wholePicture.data) }
}
