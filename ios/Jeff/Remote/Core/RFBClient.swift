// One connection to a Mac's Screen Sharing (RFB 003.889, Mac account sign-in). Protocol and message handling from PinchDesk
// (MIT, © 2026 PinchDesk contributors), rewritten for Jeff: one object per connection, everything the picture needs belongs
// to the reading task alone, every size the server names is checked before memory is taken for it, only the Mac's own
// sign-in (no VNC password, no "no sign-in"), and only through the tailnet. See ios/THIRD_PARTY_NOTICES.md.
// Nothing here is ever logged, and no text of the server's is shown.
import CoreGraphics
import Foundation
import Network

enum RFBClientError: Error, Equatable { case malformedMessage }

/// Why there is no picture (the words: UI/RemoteWords.swift).
enum RemoteFault: Error, Equatable, Sendable {
  case tailscaleOff, outside, unknownHost, unreachable, sharingOff
  /// Connected, but Screen Sharing does not get to its list of sign-ins (seen right after it was switched on).
  case notReady
  /// The Mac did not take the user name and password.
  case login
  /// More than the Mac's sign-in can carry.
  case loginTooLong
  /// The Mac turns everyone away for now (too many wrong tries, or someone else has it).
  case refused
  /// It answers, but not as a Mac with Screen Sharing does.
  case notAMac
  case lost
  /// The server's data made no sense.
  case broken
  var retry: Bool { [.unreachable, .notReady, .lost, .tailscaleOff].contains(self) }
}

struct RemoteCursor: @unchecked Sendable {
  /// Nil while the Mac hides its pointer.
  let image: CGImage?
  let hotspot: CGPoint
  let size: CGSize
}

final class RFBClient: @unchecked Sendable {
  enum Event: Sendable { case signingIn, connected, failed(RemoteFault) }
  struct Picture: @unchecked Sendable { let image: CGImage; let size: CGSize }

  // Called on the main actor.
  let onEvent: @MainActor @Sendable (Event) -> Void
  let onPicture: @MainActor @Sendable (Picture) -> Void
  let onCursor: @MainActor @Sendable (RemoteCursor) -> Void
  let onScreens: @MainActor @Sendable ([DisplaySplit.Screen]) -> Void

  private let queue = DispatchQueue(label: "dev.mosesgdev.jeff.rfb")
  private let connection: NWConnection
  private let format: RFBPixelFormat
  /// The least time between two requests; 0 = as fast as the way allows.
  private let pause: TimeInterval
  private var task: Task<Void, Never>?

  // Shared between the reading task, the watch timer and the main actor.
  private let lock = NSLock()
  private var stopped = false
  /// The time ran out, and with what.
  private var late: RemoteFault?
  /// For the greeting and the list of sign-ins; nothing of the login is sent before.
  static let greeting: TimeInterval = 8
  private let greets: TimeInterval
  private var size: (w: UInt16, h: UInt16) = (0, 0)
  /// One of the Mac's screens; nil = everything.
  private var part: CGRect?
  private var watch = LinkWatch()
  private var pointer: (x: UInt16, y: UInt16) = (0, 0)
  private var held: UInt8 = 0
  private var probed: CGRect?
  private var timer: DispatchSourceTimer?
  /// The newest picture not shown yet. A slow screen skips pictures instead of piling them up.
  private var waiting: Picture?

  // The reading task's own.
  private var buffer = Data()
  private var read = 0
  private var split = DisplaySplit(), looked: TimeInterval = 0, asked: TimeInterval = 0, screens: [DisplaySplit.Screen] = []

  /// `address` must come from `Tailnet.route`.
  init(address: String, port: UInt16, lowData: Bool = false, area: CGRect? = nil, greeting: TimeInterval = RFBClient.greeting,
       onEvent: @escaping @MainActor @Sendable (Event) -> Void,
       onPicture: @escaping @MainActor @Sendable (Picture) -> Void,
       onCursor: @escaping @MainActor @Sendable (RemoteCursor) -> Void,
       onScreens: @escaping @MainActor @Sendable ([DisplaySplit.Screen]) -> Void = { _ in }) {
    self.onEvent = onEvent; self.onPicture = onPicture; self.onCursor = onCursor; self.onScreens = onScreens
    greets = greeting; part = area; pause = lowData ? 0.2 : 0
    format = lowData ? .thousands : .fullColor
    let tcp = NWProtocolTCP.Options()
    tcp.noDelay = true
    // A dropped network shows within seconds, so the session can come back.
    tcp.enableKeepalive = true
    tcp.keepaliveIdle = 10; tcp.keepaliveInterval = 5; tcp.keepaliveCount = 3
    let how = NWParameters(tls: nil, tcp: tcp)
    how.preferNoProxies = true
    connection = NWConnection(host: NWEndpoint.Host(address), port: NWEndpoint.Port(rawValue: port) ?? 5900, using: how)
  }

  func start(_ login: MacLogin) {
    task = Task.detached(priority: .userInitiated) { [self] in
      do { try await run(login) } catch {
        let was = lock.withLock { stopped }
        end()
        guard !was else { return }
        let fault: RemoteFault = lock.withLock { late } ?? (error as? RemoteFault) ?? .broken
        await onEvent(.failed(fault))
      }
    }
  }

  /// Nothing is reported after this.
  func stop() { lock.withLock { stopped = true; waiting = nil }; task?.cancel(); end() }

  private func end() {
    lock.withLock { timer?.cancel(); timer = nil }
    connection.cancel()
  }

  // MARK: Input

  func sendPointer(x: UInt16, y: UInt16, buttons: UInt8) {
    var m = Data([5, buttons])
    m.appendUInt16BE(x); m.appendUInt16BE(y)
    post(m)
    lock.withLock {
      pointer = (x, y)
      // Moving alone rarely changes the picture.
      if buttons != 0 || held != 0 { watch.acted(at: Self.now) }
      held = buttons
    }
  }

  func sendScroll(_ s: RemoteScroll, x: UInt16, y: UInt16) {
    post(s.appleMessage(x: x, y: y))
    lock.withLock { pointer = (x, y); watch.acted(at: Self.now) }
  }

  func sendKey(_ keysym: UInt32, down: Bool) {
    var m = Data([4, down ? 1 : 0, 0, 0])
    m.appendUInt32BE(keysym)
    post(m)
    lock.withLock { watch.acted(at: Self.now) }
  }

  func refresh() { if let m = lock.withLock({ size.w > 0 ? wanted(incremental: false) : nil }) { post(m) } }

  /// Only this part from now on; nil = everything.
  func show(_ area: CGRect?) { lock.withLock { part = area }; refresh() }

  /// The request for what is shown. Call it under the lock.
  private func wanted(incremental: Bool) -> Data {
    let whole = CGRect(x: 0, y: 0, width: Int(size.w), height: Int(size.h))
    let a = part.map { $0.intersection(whole) }.flatMap { $0.width >= 1 && $0.height >= 1 ? $0.integral : nil } ?? whole
    return Self.request(incremental: incremental, x: UInt16(a.minX), y: UInt16(a.minY), width: UInt16(a.width), height: UInt16(a.height))
  }

  private func post(_ m: Data) { connection.send(content: m, completion: .contentProcessed { _ in }) }

  // MARK: The way in

  private static var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

  private func run(_ login: MacLogin) async throws {
    guard login.fits else { throw RemoteFault.loginTooLong }
    try await open()
    // The connection as it came about, not as it was planned: only now anything is read or sent.
    let path = connection.currentPath
    guard Tailnet.allows(remote: Self.address(path?.remoteEndpoint), local: Self.address(path?.localEndpoint)) else { throw RemoteFault.outside }
    let greeted = limit(greets, .notReady), deadline = limit(20 + greets, .unreachable)
    defer { greeted.cancel(); deadline.cancel() }

    // Only a Mac greets like this, and only it gets the password.
    let kinds: Data
    do {
      guard try await take(12) == Data("RFB 003.889\n".utf8) else { throw RemoteFault.notAMac }
      try await send(Data("RFB 003.889\n".utf8))
      let count = Int(try await take(1)[0])
      guard count > 0 else { throw RemoteFault.refused }
      kinds = try await take(count)
    } catch RemoteFault.lost { throw RemoteFault.notReady } // it hung up before it said anything of use
    guard kinds.contains(AppleRSAAuthentication.securityType) else { throw RemoteFault.notAMac }
    greeted.cancel()
    guard lock.withLock({ late }) == nil else { throw RemoteFault.notReady }
    await onEvent(.signingIn)
    try await signIn(login)

    try await send(Data([1]))
    let head = try await take(24)
    let w = try head.uint16BE(at: 0), h = try head.uint16BE(at: 2)
    let name = Int(try head.uint32BE(at: 20))
    guard name <= 4_096 else { throw RemoteFault.broken }
    _ = try await take(name)
    var screen = try RFBFrameBuffer(width: Int(w), height: Int(h))
    let zrle = try ZRLEDecoder(), zlib = try RFBZlibStream()
    lock.withLock { size = (w, h) }

    try await send(format.setPixelFormatMessage + Self.encodings + lock.withLock { wanted(incremental: false) })
    deadline.cancel()
    // It may have fired just now.
    if let f = lock.withLock({ late }) { throw f }
    startWatch()
    await onEvent(.connected)

    while true {
      try Task.checkCancellation()
      switch try await take(1)[0] {
      case 0: try await update(&screen, zrle, zlib)
      case 1: _ = try await take(Int(try await take(5).uint16BE(at: 3)) * 6) // colour map, not used
      case 2: break // bell
      case 3: // the Mac's clipboard: read past, never kept
        var n = Int(try await take(7).uint32BE(at: 3))
        guard n <= 16_777_216 else { throw RemoteFault.broken }
        while n > 0 { let part = min(n, 65_536); _ = try await take(part); n -= part }
      default: throw RemoteFault.broken
      }
    }
  }

  private func limit(_ seconds: TimeInterval, _ f: RemoteFault) -> DispatchWorkItem {
    let w = DispatchWorkItem { [weak self] in
      guard let self else { return }
      lock.withLock { late = late ?? f }
      connection.cancel()
    }
    queue.asyncAfter(deadline: .now() + seconds, execute: w)
    return w
  }

  static func address(_ e: NWEndpoint?) -> String? {
    guard case .hostPort(let host, _) = e else { return nil }
    switch host {
    case .ipv4(let a): return "\(a)"
    case .ipv6(let a): return "\(a)"
    default: return nil
    }
  }

  private func signIn(_ login: MacLogin) async throws {
    try await send(Data([AppleRSAAuthentication.securityType]) + AppleRSAAuthentication.keyRequest)
    let n = Int(try await take(4).uint32BE(at: 0))
    guard (7...16_384).contains(n) else { throw RemoteFault.broken }
    let packet = try await take(n)
    let key = Int(try packet.uint32BE(at: 2))
    guard key > 0, 6 + key < packet.count else { throw RemoteFault.broken }
    try await send(AppleRSAAuthentication.response(publicKeyDER: packet.subdata(in: 6..<(6 + key)), username: login.user, password: login.password))
    // A Mac that does not like the login says so, or just hangs up.
    do {
      guard try await take(4).uint32BE(at: 0) == 0, try await take(4).uint32BE(at: 0) == 0 else { throw RemoteFault.login }
    } catch RemoteFault.lost { throw lock.withLock { late } ?? .login }
  }

  private func open() async throws {
    let once = Once()
    try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
        connection.stateUpdateHandler = { [connection] state in
          switch state {
          case .ready: if once.first() { c.resume() }
          case .waiting(.posix(.ECONNREFUSED)), .failed(.posix(.ECONNREFUSED)):
            // The Mac is there, nothing listens.
            if once.first() { connection.cancel(); c.resume(throwing: RemoteFault.sharingOff) }
          case .failed: if once.first() { c.resume(throwing: RemoteFault.unreachable) }
          case .cancelled: if once.first() { c.resume(throwing: RemoteFault.lost) }
          default: break
          }
        }
        connection.start(queue: queue)
        queue.asyncAfter(deadline: .now() + 12) { [connection] in
          if once.first() { connection.cancel(); c.resume(throwing: RemoteFault.unreachable) }
        }
      }
    } onCancel: { connection.cancel() }
  }

  // MARK: Reading

  /// Exactly `n` bytes. Memory grows with what really arrived, never with what was announced.
  private func take(_ n: Int) async throws -> Data {
    guard n > 0 else { return Data() }
    while buffer.count - read < n {
      if read > 0 { buffer.removeSubrange(buffer.startIndex..<(buffer.startIndex + read)); read = 0 }
      buffer.append(try await chunk())
    }
    let from = buffer.startIndex + read
    read += n
    return Data(buffer[from..<(from + n)])
  }

  private func chunk() async throws -> Data {
    try Task.checkCancellation()
    let d: Data = try await withCheckedThrowingContinuation { c in
      connection.receive(minimumIncompleteLength: 1, maximumLength: 262_144) { d, _, _, _ in
        if let d, !d.isEmpty { c.resume(returning: d) } else { c.resume(throwing: RemoteFault.lost) }
      }
    }
    lock.withLock { watch.heard(at: Self.now) }
    return d
  }

  private func send(_ m: Data) async throws {
    try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
      connection.send(content: m, completion: .contentProcessed { e in if e == nil { c.resume() } else { c.resume(throwing: RemoteFault.lost) } })
    }
  }

  // MARK: The picture

  private func update(_ screen: inout RFBFrameBuffer, _ zrle: ZRLEDecoder, _ zlib: RFBZlibStream) async throws {
    var left = Int(try await take(3).uint16BE(at: 1))
    // The next request goes out before this one is unpacked: one round trip less on a slow way.
    let rest = pause - (Self.now - asked)
    if rest > 0 { try await Task.sleep(for: .seconds(rest)) }
    asked = Self.now
    try await send(lock.withLock { wanted(incremental: true) })

    var area = CGRect.null
    let probe = lock.withLock { probed }
    let before = probe.flatMap { screen.pixels(in: $0) }
    while left > 0 {
      left -= 1
      let r = try await take(12)
      let x = Int(try r.uint16BE(at: 0)), y = Int(try r.uint16BE(at: 2)), w = Int(try r.uint16BE(at: 4)), h = Int(try r.uint16BE(at: 6))
      let kind = Int32(bitPattern: try r.uint32BE(at: 8))
      switch kind {
      case 0, 1, 6, 16:
        // Before anything is read or unpacked for it.
        guard x + w <= screen.width, y + h <= screen.height else { throw RemoteFault.broken }
        area = area.union(CGRect(x: x, y: y, width: w, height: h))
        try await pixels(kind, x, y, w, h, &screen, zrle, zlib)
      case -239: try await cursor(CGPoint(x: x, y: y), w, h)
      case -223: // the desktop's size changed (a screen was plugged in or out)
        try screen.resize(width: w, height: h)
        lock.withLock { size = (UInt16(w), UInt16(h)); probed = nil; part = nil }
        try await send(Self.request(incremental: false, width: UInt16(w), height: UInt16(h)))
        area = CGRect(x: 0, y: 0, width: w, height: h)
      case -224: left = 0 // that was the last one
      default: throw RemoteFault.broken
      }
    }
    guard !area.isNull else { return }
    let stale = lock.withLock {
      watch.pictureArrived()
      defer { probed = nil }
      guard let probed, area.contains(probed) else { return false }
      return before != screen.pixels(in: probed)
    }
    // The Mac knew of a change it never told: there may be more elsewhere.
    if stale { refresh() }
    findScreens(screen)
    if let image = screen.makeImage() { show(Picture(image: image, size: CGSize(width: screen.width, height: screen.height))) }
  }

  /// About once a second, and only while everything is shown (else the rest of the picture is old).
  private func findScreens(_ s: RFBFrameBuffer) {
    guard Self.now - looked > 1, lock.withLock({ part == nil }) else { return }
    looked = Self.now
    let found = split.look(at: s.rgba, width: s.width, height: s.height)
    guard found != screens else { return }
    screens = found
    Task { @MainActor [self] in if !lock.withLock({ stopped }) { onScreens(found) } }
  }

  private func pixels(_ kind: Int32, _ x: Int, _ y: Int, _ w: Int, _ h: Int, _ screen: inout RFBFrameBuffer, _ zrle: ZRLEDecoder, _ zlib: RFBZlibStream) async throws {
    let count = w * h
    switch kind {
    case 1:
      let from = try await take(4)
      try screen.applyCopyRect(sourceX: Int(try from.uint16BE(at: 0)), sourceY: Int(try from.uint16BE(at: 2)), destinationX: x, destinationY: y, width: w, height: h)
    case 0:
      let raw = try await take(count * format.bytesPerPixel)
      try screen.applyRGBA(x: x, y: y, width: w, height: h, pixels: format.rgbaData(from: raw, count: count))
    default:
      let n = Int(try await take(4).uint32BE(at: 0))
      // Packed is never much longer than the plain pixels.
      guard n <= count * 5 + 1_048_576 else { throw RemoteFault.broken }
      let packed = try await take(n)
      let rgba = kind == 16 ? try zrle.decode(packed, width: w, height: h, format: format)
        : try format.rgbaData(from: zlib.decompress(packed, expectedSize: count * format.bytesPerPixel), count: count)
      try screen.applyRGBA(x: x, y: y, width: w, height: h, pixels: rgba)
    }
  }

  private func show(_ p: Picture) {
    let first = lock.withLock { defer { waiting = stopped ? nil : p }; return waiting == nil }
    guard first else { return }
    Task { @MainActor [self] in
      let newest = lock.withLock { defer { waiting = nil }; return waiting }
      if let newest { onPicture(newest) }
    }
  }

  private func cursor(_ spot: CGPoint, _ w: Int, _ h: Int) async throws {
    guard w <= 512, h <= 512 else { throw RemoteFault.broken }
    let raw = try await take(w * h * format.bytesPerPixel)
    let row = (w + 7) / 8
    let mask = try await take(row * h)
    var image: CGImage?
    if w > 0, h > 0 {
      var rgba = try format.rgbaData(from: raw, count: w * h)
      for y in 0..<h { for x in 0..<w where mask[y * row + x / 8] & (0x80 >> UInt8(x % 8)) == 0 {
        let o = (y * w + x) * 4
        rgba.replaceSubrange(o..<(o + 4), with: [0, 0, 0, 0])
      } }
      image = RFBFrameBuffer.makeImage(rgba: rgba, width: w, height: h, hasAlpha: true)
    }
    let c = RemoteCursor(image: image, hotspot: spot, size: CGSize(width: w, height: h))
    Task { @MainActor [self] in if !lock.withLock({ stopped }) { onCursor(c) } }
  }

  // MARK: Noticing a picture that stands still

  private func startWatch() {
    let t = DispatchSource.makeTimerSource(queue: queue)
    t.schedule(deadline: .now() + 0.25, repeating: 0.25, leeway: .milliseconds(50))
    t.setEventHandler { [weak self] in self?.check() }
    lock.withLock { watch.acted(at: Self.now); timer = t }
    t.resume()
  }

  private func check() {
    let (step, p, s) = lock.withLock { (watch.check(at: Self.now), pointer, size) }
    switch step {
    case .wait: break
    case .probe:
      let side: UInt16 = 192, w = min(side, s.w), h = min(side, s.h)
      let x = min(p.x - min(p.x, side / 2), s.w - w), y = min(p.y - min(p.y, side / 2), s.h - h)
      lock.withLock { probed = CGRect(x: Int(x), y: Int(y), width: Int(w), height: Int(h)) }
      // Not incremental, so there has to be an answer even if nothing changed.
      post(Self.request(incremental: false, x: x, y: y, width: w, height: h))
    case .giveUp: end() // the reading task reports it as lost
    }
  }

  // MARK: Messages

  /// ZRLE, Zlib, CopyRect, Raw; then the pointer's shape, the desktop's size, "last rectangle".
  static let encodings: Data = {
    let kinds: [Int32] = [16, 6, 1, 0, -239, -223, -224]
    var m = Data([2, 0])
    m.appendUInt16BE(UInt16(kinds.count))
    for k in kinds { m.appendInt32BE(k) }
    return m
  }()

  static func request(incremental: Bool, x: UInt16 = 0, y: UInt16 = 0, width: UInt16, height: UInt16) -> Data {
    var m = Data([3, incremental ? 1 : 0])
    for v in [x, y, width, height] { m.appendUInt16BE(v) }
    return m
  }
}

private final class Once: @unchecked Sendable {
  private let lock = NSLock()
  private var done = false
  func first() -> Bool { lock.withLock { defer { done = true }; return !done } }
}
