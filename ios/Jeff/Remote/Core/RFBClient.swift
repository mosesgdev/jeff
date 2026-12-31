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
  /// Jeff Bildschirm (the stream), when there is no login for Screen Sharing to go back to.
  case streamOff, streamLocked, streamNotAllowed, streamUnpaired, streamOtherMac, streamTaken, streamStopped, streamLost
  var retry: Bool { [.unreachable, .notReady, .lost, .tailscaleOff].contains(self) }
}

struct RemoteCursor: @unchecked Sendable {
  /// Nil while the Mac hides its pointer.
  let image: CGImage?
  let hotspot: CGPoint
  let size: CGSize
}

final class RFBClient: RemoteWire, @unchecked Sendable {
  enum Event: Sendable { case signingIn, connected, failed(RemoteFault) }
  /// `size` is the Mac's own, in its pixels; the image may be smaller (PictureAim).
  struct Picture: @unchecked Sendable { let image: CGImage; let size: CGSize }

  // Called on the main actor.
  let onEvent: @MainActor @Sendable (Event) -> Void
  let onPicture: @MainActor @Sendable (Picture) -> Void
  let onCursor: @MainActor @Sendable (RemoteCursor) -> Void
  let onScreens: @MainActor @Sendable ([DisplaySplit.Screen]) -> Void
  let onReading: @MainActor @Sendable (RemoteReading) -> Void

  private let queue = DispatchQueue(label: "dev.mosesgdev.jeff.rfb")
  private let connection: NWConnection
  private var task: Task<Void, Never>?

  // Shared between the reading task, the watch timer and the main actor.
  private let lock = NSLock()
  private var stopped = false
  /// The time ran out, and with what.
  private var late: RemoteFault?
  /// For the greeting and the list of sign-ins; nothing of the login is sent before.
  static let greeting: TimeInterval = 8
  private let greets: TimeInterval
  private var meter = LinkMeter()
  private var saving: RemoteSaving
  private var saves: Bool { saving == .auto ? meter.slow : saving == .on }

  /// The desk in the Mac's own pixels. The pointer always speaks in these.
  private var full = (w: 0, h: 0)
  /// The picture on the wire is this many times smaller, and exactly this big.
  private var level = 1, wire = (w: 0, h: 0)
  /// One of the Mac's screens; nil = everything.
  private var part: CGRect?
  /// What of it is on the glass, and pixels of the glass for one of the Mac's; before the view knows, a guess from the glass.
  private var seen: CGRect?, need: CGFloat?
  private let glass: CGSize
  /// What is kept up to date.
  private var aim = PictureAim()

  /// The scaling message is Apple's own and undocumented (ios/README.md "The Mac's screen"): what is asked for counts only once the
  /// Mac names the new size. If it never does, everything goes on in full size.
  private enum Scaling { case untried, works, off }
  private var scaling = Scaling.untried
  private var scaled: (level: Int, at: TimeInterval, tries: Int)?
  /// True while a size was asked for that this Mac never confirmed: if it hangs up now, that may be why.
  var scalingInDoubt: Bool { lock.withLock { scaling == .untried && scaled != nil } }

  /// Something this Mac was not certain to know is in use: a scaled picture, or colours changed on the way.
  var usesNew: Bool { lock.withLock { scaling == .works || recoloured } }
  private var recoloured = false

  /// A request for a part whether it changed or not. The Mac remembers one request, the last: nothing else may be asked until
  /// it is answered. In wire pixels; `got` is what came of it.
  private struct Whole { var area: CGRect, at: TimeInterval, tries = 0, got = CGRect.null }
  private var whole: Whole?
  /// The next request for changes is out already, or waits for its moment.
  private var askedAhead = false, asked: TimeInterval = 0, acted: TimeInterval = 0
  /// Changing colours waits for a moment when the Mac owes nothing: `gap` asks for a tiny corner, and its answer is that moment.
  private var gap: (area: CGRect, at: TimeInterval)?, stays = false

  private var watch = LinkWatch()
  private var pointer: (x: UInt16, y: UInt16) = (0, 0)
  private var held: UInt8 = 0
  private var probed: CGRect?
  /// Input that waits a few milliseconds for more of its kind.
  private var line = Data(), move: Data?, roll: (step: RemoteScroll, x: UInt16, y: UInt16)?, flushing = false, flushed: TimeInterval = 0
  private var timer: DispatchSourceTimer?
  /// The newest picture not shown yet. A slow screen skips pictures instead of piling them up.
  private var waiting: Picture?

  // The reading task's own.
  private var buffer = Data()
  private var read = 0
  private var format = RFBPixelFormat.fullColor
  private var split = DisplaySplit(), looked: TimeInterval = 0, drawn: TimeInterval = 0, screens: [DisplaySplit.Screen] = []

  /// `address` must come from `Tailnet.route`.
  init(address: String, port: UInt16, saving: RemoteSaving = .off, scales: Bool = true, area: CGRect? = nil, seen: CGRect? = nil, need: CGFloat? = nil,
       glass: CGSize = .zero, greeting: TimeInterval = RFBClient.greeting,
       onEvent: @escaping @MainActor @Sendable (Event) -> Void,
       onPicture: @escaping @MainActor @Sendable (Picture) -> Void,
       onCursor: @escaping @MainActor @Sendable (RemoteCursor) -> Void,
       onScreens: @escaping @MainActor @Sendable ([DisplaySplit.Screen]) -> Void = { _ in },
       onReading: @escaping @MainActor @Sendable (RemoteReading) -> Void = { _ in }) {
    self.onEvent = onEvent; self.onPicture = onPicture; self.onCursor = onCursor; self.onScreens = onScreens; self.onReading = onReading
    greets = greeting; part = area; self.saving = saving; self.seen = seen; self.need = need; self.glass = glass
    // Without scaling the colours are not changed on the way either: the plainest protocol there is.
    if !scales { scaling = .off; stays = true }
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

  /// Input goes before everything else that is sent, and never waits for a picture. Only a pointer that moves without a button, and
  /// the many small steps of one scroll, are gathered for a few milliseconds: each costs a packet, and only the last counts.
  func sendPointer(x: UInt16, y: UInt16, buttons: UInt8) {
    var m = Data([5, buttons])
    m.appendUInt16BE(x); m.appendUInt16BE(y)
    lock.withLock {
      pointer = (x, y)
      // Moving alone rarely changes the picture.
      let moves = buttons == 0 && held == 0
      if !moves { watch.acted(at: Self.now); acted = Self.now }
      let drags = buttons != 0 && buttons == held
      held = buttons
      if moves { if roll != nil { gather() }; move = m; later() } else {
        gather(); line += m
        // Every point of a line drawn with the pencil arrives, several to a packet.
        if drags { later() } else { flush() }
      }
    }
  }

  func sendScroll(_ s: RemoteScroll, x: UInt16, y: UInt16) {
    lock.withLock {
      pointer = (x, y); watch.acted(at: Self.now); acted = Self.now
      let goesOn = s.phase == .changed || s.momentum == .continued
      if goesOn, let r = roll, r.step.phase == s.phase, r.step.momentum == s.momentum {
        var sum = s
        sum.x += r.step.x; sum.y += r.step.y; sum.linesX += r.step.linesX; sum.linesY += r.step.linesY
        roll = (sum, x, y); return later()
      }
      gather(); roll = (s, x, y)
      if goesOn { later() } else { gather(); flush() }
    }
  }

  func sendKey(_ keysym: UInt32, down: Bool) {
    var m = Data([4, down ? 1 : 0, 0, 0])
    m.appendUInt32BE(keysym)
    lock.withLock { watch.acted(at: Self.now); acted = Self.now; gather(); line += m; flush() }
  }

  /// What waits, in its order, into the line. Under the lock, like the two below.
  private func gather() {
    if let m = move { line += m; move = nil }
    if let r = roll { line += r.step.appleMessage(x: r.x, y: r.y); roll = nil }
  }
  private func flush() {
    gather()
    guard !line.isEmpty else { return }
    post(line); line = Data(); flushed = Self.now
  }
  private func later() {
    let wait = (saves ? 0.033 : 0.012) - (Self.now - flushed)
    if wait <= 0 { return flush() }
    guard !flushing else { return }
    flushing = true
    queue.asyncAfter(deadline: .now() + wait) { [weak self] in
      guard let self else { return }
      lock.withLock { flushing = false; flush() }
    }
  }

  // MARK: What to ask for

  /// The part on the glass anew, whether it changed or not.
  /// Not while the colours change: its answer would still come in the old ones, and everything is asked for anew right after.
  func refresh() { lock.withLock { if full.w > 0, scaled == nil, gap == nil { again() } } }

  /// Only this part from now on; nil = everything.
  func show(_ area: CGRect?) { lock.withLock { part = area; seen = nil; need = nil; retarget(force: true) } }

  /// What the view shows of the Mac now, in the Mac's pixels, and pixels of the glass for one of them.
  func look(at area: CGRect, need n: CGFloat) { lock.withLock { seen = area; need = n; retarget() } }

  func save(_ s: RemoteSaving) { lock.withLock { saving = s; turned() } }

  /// All of these under the lock.
  private var desk: CGRect { CGRect(x: 0, y: 0, width: full.w, height: full.h) }
  private var shown: CGRect { part.map { $0.intersection(desk) }.flatMap { $0.width >= 1 && $0.height >= 1 ? $0 : nil } ?? desk }

  private func onWire(_ a: CGRect, _ level: Int) -> CGRect {
    let all = PictureAim.size(full.w, full.h, level), k = 1 / CGFloat(level)
    let r = level == 1 ? a.integral : CGRect(x: a.minX * k, y: a.minY * k, width: a.width * k, height: a.height * k).integral
    return r.intersection(CGRect(x: 0, y: 0, width: all.w, height: all.h))
  }

  private func retarget(force: Bool = false) {
    guard full.w > 0, gap == nil else { return }
    let shown = shown, before = aim
    let need = need ?? (glass.width > 0 ? min(glass.width / shown.width, glass.height / shown.height) : 1)
    var now = aim
    now.level = scaled?.level ?? level
    aim = PictureAim.choose(shown: shown, seen: seen ?? shown, need: need, slow: saves, scales: scaling != .off, now: now)
    if aim.level != now.level {
      scaled = (aim.level, Self.now, 0)
      post(Self.scale(1 / Double(aim.level)))
      again()
    } else if scaled != nil { if force || aim != before { again() } } else if force || !before.area.contains(aim.area) || before.level != aim.level {
      again()
    } else if aim != before, whole == nil {
      post(changes())
    }
  }

  /// Everything of what is kept up to date.
  private func again() {
    probed = nil // the Mac forgets that one now
    whole = Whole(area: onWire(aim.area, scaled?.level ?? level), at: Self.now)
    post(Self.request(false, whole!.area))
  }
  private func changes() -> Data { asked = Self.now; return Self.request(true, onWire(aim.area, level)) }

  /// The next request, one at a time. On a slow way ten a second are plenty, unless he just did something.
  private func ask() {
    guard whole == nil, scaled == nil, gap == nil, probed == nil, !askedAhead else { return }
    askedAhead = true
    let wait = saves && Self.now - acted > 1.5 ? 0.1 - (Self.now - asked) : 0
    guard wait > 0 else { return post(changes()) }
    queue.asyncAfter(deadline: .now() + wait) { [weak self] in
      guard let self else { return }
      lock.withLock { if whole == nil, scaled == nil, gap == nil { post(changes()) } }
    }
  }

  /// Saving began or ended. Colours first, since the Mac may owe nothing when they change; the size follows.
  private func turned() {
    guard full.w > 0 else { return }
    if miscoloured {
      guard scaled == nil else { return } // one thing at a time: `check` comes back to it
      probed = nil
      let corner = CGRect(x: 0, y: 0, width: min(16, wire.w), height: min(16, wire.h))
      gap = (corner, Self.now); whole = nil
      post(Self.request(false, corner))
    } else { retarget() }
  }

  private var miscoloured: Bool { !stays && gap == nil && full.w > 0 && (format == .thousands) != saves }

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
      let t = Self.now
      try await send(Data("RFB 003.889\n".utf8))
      let count = Int(try await take(1)[0])
      lock.withLock { meter.greeted(in: Self.now - t) }
      guard count > 0 else { throw RemoteFault.refused }
      kinds = try await take(count)
    } catch RemoteFault.lost { throw RemoteFault.notReady } // it hung up before it said anything of use
    guard kinds.contains(AppleRSAAuthentication.securityType) else { throw RemoteFault.notAMac }
    greeted.cancel()
    guard lock.withLock({ late }) == nil else { throw RemoteFault.notReady }
    await onEvent(.signingIn)
    try await signIn(login)

    let t = Self.now
    try await send(Data([1]))
    let head = try await take(24)
    lock.withLock { meter.greeted(in: Self.now - t) }
    let w = try head.uint16BE(at: 0), h = try head.uint16BE(at: 2)
    let name = Int(try head.uint32BE(at: 20))
    guard name <= 4_096 else { throw RemoteFault.broken }
    _ = try await take(name)
    var screen = try RFBFrameBuffer(width: Int(w), height: Int(h))
    let zrle = try ZRLEDecoder(), zlib = try RFBZlibStream()
    lock.withLock {
      full = (Int(w), Int(h)); wire = full
      format = saves ? .thousands : .fullColor
      post(format.setPixelFormatMessage + Self.encodings)
      retarget(force: true)
    }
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
  /// `after` = about how many more follow in this update: when no more is left than arrives during one round trip, the next request
  /// goes out. Earlier the Mac would answer with a picture that is old when it arrives, later the way would stand empty.
  private func take(_ n: Int, after: Int? = nil) async throws -> Data {
    guard n > 0 else { return Data() }
    while true {
      if let after { let left = n - (buffer.count - read) + after; lock.withLock { if Double(max(left, 0)) <= (meter.delay ?? 1) * (meter.room ?? .infinity) { ask() } } }
      guard buffer.count - read < n else { break }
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
    lock.withLock { watch.heard(at: Self.now); meter.got(d.count, at: Self.now) }
    return d
  }

  private func send(_ m: Data) async throws {
    try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
      connection.send(content: m, completion: .contentProcessed { e in if e == nil { c.resume() } else { c.resume(throwing: RemoteFault.lost) } })
    }
  }

  // MARK: The picture

  private func update(_ screen: inout RFBFrameBuffer, _ zrle: ZRLEDecoder, _ zlib: RFBZlibStream) async throws {
    let came = Self.now
    var left = Int(try await take(3).uint16BE(at: 1))
    let open = left == 0xffff // the Mac did not count them
    // Too early to be the answer to what was only just asked.
    let answers = lock.withLock { askedAhead = false; return whole.map { came - $0.at >= (meter.delay ?? 0) * 0.7 } ?? false }

    var area = CGRect.null, bytes = 0, rects = 0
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
        let here = CGRect(x: x, y: y, width: w, height: h)
        area = area.union(here); rects += 1
        if answers { lock.withLock { arrived(here) } }
        bytes += try await pixels(kind, x, y, w, h, &screen, zrle, zlib) { n in open ? 0 : left * (bytes + n) / rects }
        // A big change on a slow way is seen growing.
        if left > 0, Self.now - drawn > 0.15 { draw(screen) }
      case -239: try await cursor(CGPoint(x: x, y: y), w, h)
      case -223: try resized(w, h, &screen)
      case -224: left = 0 // that was the last one
      default: throw RemoteFault.broken
      }
    }
    let stale = lock.withLock {
      if !area.isNull { meter.filled(bytes, in: Self.now - came); watch.pictureArrived() }
      // The Mac owes nothing now: from here on it speaks in the new colours.
      if let g = gap, !area.isNull, g.area.insetBy(dx: -8, dy: -8).contains(area) {
        gap = nil; format = saves ? .thousands : .fullColor; recoloured = true
        post(format.setPixelFormatMessage)
        retarget(force: true)
      }
      defer { if let p = probed, area.contains(p) { probed = nil } }
      guard let probed, area.contains(probed) else { return false }
      return before != screen.pixels(in: probed)
    }
    // The Mac knew of a change it never told: there may be more elsewhere.
    if stale { refresh() }
    lock.withLock { ask() }
    guard !area.isNull else { return }
    findScreens(screen)
    draw(screen)
  }

  /// A piece of what was asked for whole. Under the lock.
  private func arrived(_ r: CGRect) {
    guard var w = whole else { return }
    w.got = w.got.union(r)
    // A pixel at the edge may be lost to rounding.
    whole = w.got.insetBy(dx: -2, dy: -2).contains(w.area) ? nil : w
  }

  /// The picture has a new size: the one asked for, or the desk itself changed (a screen was plugged in or out). The Mac forgets
  /// a request it had by then; one that reached it a moment later is answered right behind this.
  private func resized(_ w: Int, _ h: Int, _ screen: inout RFBFrameBuffer) throws {
    let kept = try lock.withLock { () -> Bool in
      guard w > 0, h > 0 else { throw RemoteFault.broken }
      defer { wire = (w, h) }
      if let s = scaled {
        let want = PictureAim.size(full.w, full.h, s.level)
        if abs(w - want.w) <= 3, abs(h - want.h) <= 3 {
          level = s.level; scaled = nil; scaling = .works
          if level == 1 { full = (w, h) }
          return true
        }
      }
      if (w, h) == wire { return true }
      full = (w * level, h * level); probed = nil; part = nil; seen = nil; need = nil; aim = PictureAim(level: level, area: desk); scaled = nil
      return false
    }
    // What is there stays, larger or smaller, until the new one arrives.
    if kept { try screen.rescale(width: w, height: h) } else { try screen.resize(width: w, height: h) }
    let more = buffer.count > read, t = Self.now
    lock.withLock {
      probed = nil; gap = nil
      let on = aim
      retarget()
      guard kept, whole != nil, scaled == nil, aim == on else { if scaled == nil { again() }; return }
      if more { return }
      queue.asyncAfter(deadline: .now() + 0.08) { [weak self] in
        guard let self else { return }
        lock.withLock { if whole != nil, scaled == nil, watch.lastHeard <= t { again() } }
      }
    }
    draw(screen)
  }

  private func draw(_ s: RFBFrameBuffer) {
    drawn = Self.now
    guard let image = s.makeImage() else { return }
    show(Picture(image: image, size: lock.withLock { meter.showed(at: Self.now); return CGSize(width: full.w, height: full.h) }))
  }

  /// About once a second, and only while everything is shown (else the rest of the picture is old).
  private func findScreens(_ s: RFBFrameBuffer) {
    let (all, size) = lock.withLock { (whole == nil && scaled == nil && aim.area == desk, full) }
    guard all, Self.now - looked > 1 else { return }
    looked = Self.now
    let found = split.look(at: s.rgba, width: s.width, height: s.height, full: size)
    guard found != screens else { return }
    screens = found
    Task { @MainActor [self] in if !lock.withLock({ stopped }) { onScreens(found) } }
  }

  private func pixels(_ kind: Int32, _ x: Int, _ y: Int, _ w: Int, _ h: Int, _ screen: inout RFBFrameBuffer, _ zrle: ZRLEDecoder, _ zlib: RFBZlibStream, after: (Int) -> Int) async throws -> Int {
    let count = w * h
    switch kind {
    case 1:
      let from = try await take(4, after: after(4))
      try screen.applyCopyRect(sourceX: Int(try from.uint16BE(at: 0)), sourceY: Int(try from.uint16BE(at: 2)), destinationX: x, destinationY: y, width: w, height: h)
      return 4
    case 0:
      let n = count * format.bytesPerPixel
      let raw = try await take(n, after: after(n))
      try screen.applyRGBA(x: x, y: y, width: w, height: h, pixels: format.rgbaData(from: raw, count: count))
      return n
    default:
      let n = Int(try await take(4).uint32BE(at: 0))
      // Packed is never much longer than the plain pixels.
      guard n <= count * 5 + 1_048_576 else { throw RemoteFault.broken }
      let packed = try await take(n, after: after(n))
      let rgba = kind == 16 ? try zrle.decode(packed, width: w, height: h, format: format)
        : try format.rgbaData(from: zlib.decompress(packed, expectedSize: count * format.bytesPerPixel), count: count)
      try screen.applyRGBA(x: x, y: y, width: w, height: h, pixels: rgba)
      return n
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
    // The Mac scales its pointer with the picture.
    let k = CGFloat(lock.withLock { level })
    let c = RemoteCursor(image: image, hotspot: CGPoint(x: spot.x * k, y: spot.y * k), size: CGSize(width: CGFloat(w) * k, height: CGFloat(h) * k))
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

  private var ticks = 0
  private func check() {
    let t = Self.now
    let step = lock.withLock { () -> LinkWatch.Step in
      watch.delay = meter.delay ?? 0
      if meter.judge(at: t) && saving == .auto || miscoloured && whole == nil { turned() }
      overdue(t)
      return watch.check(at: t)
    }
    switch step {
    case .wait: break
    // A request that got lost costs ten bytes to repeat, and the Mac answers only if something changed.
    case .nudge: lock.withLock { if whole == nil, scaled == nil, gap == nil { post(changes()) } }
    case .probe:
      lock.withLock {
        guard whole == nil, scaled == nil, gap == nil else { return }
        let side = 192, w = min(side, wire.w), h = min(side, wire.h)
        let x = min(max(Int(pointer.x) / level - side / 2, 0), wire.w - w), y = min(max(Int(pointer.y) / level - side / 2, 0), wire.h - h)
        let r = CGRect(x: x, y: y, width: w, height: h)
        probed = r
        // Not incremental, so there has to be an answer even if nothing changed.
        post(Self.request(false, r))
      }
    case .giveUp: end() // the reading task reports it as lost
    }
    ticks += 1
    if ticks % 4 == 0 { read(t) }
  }

  /// Something asked for and not answered, while nothing else arrives either. Under the lock.
  private func overdue(_ t: TimeInterval) {
    let patience = max(2, 5 * (meter.delay ?? 0))
    func late(_ at: TimeInterval) -> Bool { t - max(at, watch.lastHeard) > patience }
    if let g = gap, late(g.at) { gap = nil; stays = true; retarget(force: true) } else if var s = scaled, late(s.at) {
      if scaling == .works, s.tries < 3 {
        s.tries += 1; s.at = t; scaled = s
        post(Self.scale(1 / Double(s.level))); again()
      } else { scaled = nil; scaling = .off; aim.level = level; retarget(force: true) }
    } else if let w = whole, scaled == nil, late(w.at) {
      if w.tries < 3 { again(); whole?.tries = w.tries + 1 } else { whole = nil; askedAhead = false; ask() }
    }
  }

  /// Once a second: the system's figure for the way, and the gauge.
  private func read(_ t: TimeInterval) {
    let report = connection.startDataTransferReport()
    queue.asyncAfter(deadline: .now() + 0.9) { [weak self] in
      guard let self else { return }
      report.collect(queue: queue) { r in self.lock.withLock { self.meter.system(r.aggregatePathReport.transportSmoothedRTT) } }
    }
    let now = lock.withLock { () -> RemoteReading in
      let r = meter.rates(at: t), a = onWire(shown, level)
      return RemoteReading(delay: meter.delay, bytes: r.bytes, pictures: r.pictures, sent: a.size, whole: shown.size, saving: saves)
    }
    Task { @MainActor [self] in if !lock.withLock({ stopped }) { onReading(now) } }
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

  /// Apple's own: the picture comes this much smaller, from the next desktop size on.
  static func scale(_ s: Double) -> Data {
    var m = Data([8, 0])
    withUnsafeBytes(of: s.bitPattern.bigEndian) { m.append(contentsOf: $0) }
    return m
  }

  private static func request(_ changes: Bool, _ a: CGRect) -> Data {
    request(incremental: changes, x: UInt16(a.minX), y: UInt16(a.minY), width: UInt16(a.width), height: UInt16(a.height))
  }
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
