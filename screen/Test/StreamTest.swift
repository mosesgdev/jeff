// The whole stream without a Mac's screen: made-up pictures, the real encoder, the real encryption, a slow way in between, the
// iPad's own client and decoder. No permission, no window, only 127.0.0.1. Run: screen/test.sh
import CoreGraphics
import CoreVideo
import CryptoKit
import Foundation
import Network

final class Notes: DeviceBook, @unchecked Sendable {
  let me = Curve25519.KeyAgreement.PrivateKey()
  private let l = NSLock(); private var d: [PairedDevice] = []
  var devices: [PairedDevice] { l.withLock { d } }
  func add(_ x: PairedDevice) -> Bool { l.withLock { d.append(x) }; return true }
  func remove(_ k: Data) { l.withLock { d.removeAll { $0.key == k } } }
}

/// A page of text that scrolls when told to. Drawn once; each picture is a cut-out, as in a real window.
final class Paper: PictureSource, @unchecked Sendable {
  let screens = [StreamScreen(id: 1, name: "Testbild", width: 3024, height: 1964, isMain: true), StreamScreen(id: 2, name: "Zweites", width: 1920, height: 1200, isMain: false)]
  private let q = DispatchQueue(label: "paper"), l = NSLock()
  private var timer: DispatchSourceTimer?, moves = false, offset = 0
  private let sheet: CGImage
  init() {
    let w = 3024, h = 6000
    let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
    c.setFillColor(red: 0.98, green: 0.98, blue: 0.97, alpha: 1); c.fill(CGRect(x: 0, y: 0, width: w, height: h))
    var g = SystemRandomNumberGenerator()
    for row in 0..<150 {
      var x = 60.0
      while x < 2900 { // words of small strokes, about as busy as 13 point text at 2x
        for _ in 0..<Int.random(in: 2...9, using: &g) {
          c.setFillColor(gray: Double.random(in: 0.05...0.35, using: &g), alpha: 1)
          c.fill(CGRect(x: x, y: Double(row) * 40 + 8, width: 3, height: Double.random(in: 10...20, using: &g)))
          c.fill(CGRect(x: x, y: Double(row) * 40 + Double.random(in: 8...22, using: &g), width: 10, height: 3))
          x += 14
        }
        x += 14
      }
    }
    sheet = c.makeImage()!
  }
  func scroll(_ on: Bool) { l.withLock { moves = on } }
  private(set) var truth: CGImage?
  private var last: (UInt32, CGRect, CGSize)?
  var asked: (UInt32, CGRect, CGSize)? { l.withLock { last } }
  func show(_ s: UInt32, part: CGRect, size: CGSize, picture: @escaping @Sendable (CVPixelBuffer, CGRect) -> Void) {
    l.withLock { last = (s, part, size) }
    q.async { [self] in
      timer?.cancel()
      var first = true
      let t = DispatchSource.makeTimerSource(queue: q)
      t.schedule(deadline: .now(), repeating: .milliseconds(16))
      t.setEventHandler { [self] in
        let m = l.withLock { () -> Bool in if moves { offset = (offset + 12) % 3500 }; return moves }
        guard m || first else { return }
        first = false
        var b: CVPixelBuffer?
        CVPixelBufferCreate(nil, Int(size.width), Int(size.height), kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &b)
        CVPixelBufferLockBaseAddress(b!, [])
        let c = CGContext(data: CVPixelBufferGetBaseAddress(b!), width: Int(size.width), height: Int(size.height), bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(b!), space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
        c.interpolationQuality = .medium
        c.draw(sheet.cropping(to: part.offsetBy(dx: 0, dy: CGFloat(offset)))!, in: CGRect(origin: .zero, size: size))
        let i = c.makeImage()
        CVPixelBufferUnlockBaseAddress(b!, [])
        l.withLock { truth = i }
        nonisolated(unsafe) let done = b!
        picture(done, part)
      }
      timer = t; t.resume()
    }
  }
  func stop() { q.async { self.timer?.cancel(); self.timer = nil } }
  func cursor(fresh: Bool) -> FromMac? { fresh ? .cursor(width: 2, height: 2, hotX: 0, hotY: 0, rgba: Data(repeating: 255, count: 16)) : nil }
}

final class HandList: Hand, @unchecked Sendable {
  private let l = NSLock(); private var a: [String] = []
  var all: [String] { l.withLock { a } }
  private func add(_ s: String) { l.withLock { a.append(s) } }
  func pointer(_ s: UInt32, _ p: CGPoint, buttons: UInt8) { add("p\(Int(p.x)),\(Int(p.y)),\(buttons)") }
  func scroll(_ s: UInt32, _ p: CGPoint, dx: Int, dy: Int, phase: UInt8, momentum: UInt8) { add("s\(dx),\(dy)") }
  func key(_ k: UInt32, down: Bool) { add("k\(k),\(down)") }
  func letGo() { add("letgo") }
}

/// A slow way between two sockets: so many bits a second, so long one way, and it can stop altogether.
final class SlowWay: @unchecked Sendable {
  let port: UInt16
  private let fd: Int32, to: UInt16, delay: Double, rate: Double
  private let l = NSLock(); private var stuck = false, socks: [Int32] = [], n = 0
  var bytes: Int { l.withLock { n } }
  func block(_ on: Bool) { l.withLock { stuck = on } }
  init(to: UInt16, delay: Double, rate: Double) {
    self.to = to; self.delay = delay; self.rate = rate
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    self.fd = fd
    var a = sockaddr_in(); a.sin_family = sa_family_t(AF_INET); a.sin_addr.s_addr = inet_addr("127.0.0.1")
    var len = socklen_t(MemoryLayout<sockaddr_in>.size)
    withUnsafeMutablePointer(to: &a) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { p in bind(fd, p, len); listen(fd, 8); _ = getsockname(fd, p, &len) } }
    port = UInt16(bigEndian: a.sin_port)
    Thread.detachNewThread { [self] in
      while true {
        let c = accept(fd, nil, nil); guard c >= 0 else { return }
        let s = socket(AF_INET, SOCK_STREAM, 0)
        var t = sockaddr_in(); t.sin_family = sa_family_t(AF_INET); t.sin_addr.s_addr = inet_addr("127.0.0.1"); t.sin_port = to.bigEndian
        let ok = withUnsafePointer(to: &t) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(s, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
        guard ok == 0 else { close(c); close(s); continue }
        var one: Int32 = 1
        for x in [c, s] { setsockopt(x, IPPROTO_TCP, TCP_NODELAY, &one, 4); setsockopt(x, SOL_SOCKET, SO_NOSIGPIPE, &one, 4) }
        pipe(s, c, slow: true); pipe(c, s, slow: false)
      }
    }
  }
  private func pipe(_ a: Int32, _ b: Int32, slow: Bool) {
    let q = DispatchQueue(label: "way"), room = DispatchSemaphore(value: 64) // up to 512 kB lie on the way, like a relay's buffer
    Thread.detachNewThread { [self] in
      var free = 0.0, buf = [UInt8](repeating: 0, count: 8_192)
      while true {
        room.wait()
        let k = read(a, &buf, buf.count); guard k > 0 else { q.asyncAfter(deadline: .now() + delay) { shutdown(b, SHUT_RDWR) }; shutdown(a, SHUT_RDWR); return }
        while l.withLock({ stuck }) { usleep(20_000) }
        let d = Data(buf[0..<k]), now = ProcessInfo.processInfo.systemUptime
        if slow { l.withLock { n += k } }
        free = max(free, now) + (slow ? Double(k * 8) / rate : 0)
        q.asyncAfter(deadline: .now() + (free - now) + delay) { _ = d.withUnsafeBytes { write(b, $0.baseAddress!, k) }; room.signal() }
      }
    }
  }
}

@MainActor final class Glass {
  var states: [FromMac.State] = [], screens: [StreamScreen] = [], code: String?, mac: Data?, end: StreamClient.End?
  var pictures: [(at: TimeInterval, p: StreamClient.Picture)] = [], cursors = 0, reading: RemoteReading?
  var client: StreamClient?
  func open(_ port: UInt16, _ key: NoiseXX.Private, _ mac: Data?, look: Bool = true) {
    let c = StreamClient(address: "127.0.0.1", port: port, key: key, mac: mac,
      onEvent: { e in
        switch e {
        case .state(let s, let l): self.states.append(s); self.screens = l; if s == .ready, look { self.client?.look(screen: 1, part: CGRect(x: 0, y: 0, width: 3024, height: 1964), glass: CGSize(width: 2752, height: 2064)) }
        case .code(let c): self.code = c
        case .paired(let m): self.mac = m
        case .ended(let e): self.end = e
        }
      },
      onPicture: { self.pictures.append((ProcessInfo.processInfo.systemUptime, $0)); if self.pictures.count > 3_000 { self.pictures.removeFirst(1_000) } },
      onCursor: { _ in self.cursors += 1 }, onReading: { self.reading = $0 })
    client = c; c.start()
  }
}

@MainActor var failed = 0
@MainActor func check(_ ok: Bool, _ what: String) { print(ok ? "ok   " : "FALSCH", what); if !ok { failed += 1 } }
@MainActor func until(_ s: Double = 6, _ c: () -> Bool) async -> Bool { for _ in 0..<Int(s * 100) { if c() { return true }; try? await Task.sleep(for: .milliseconds(10)) }; return c() }
func pause(_ s: Double) async { try? await Task.sleep(for: .seconds(s)) }

final class Box<T>: @unchecked Sendable { private let l = NSLock(); private var v: T; init(_ v: T) { self.v = v }; var value: T { get { l.withLock { v } } set { l.withLock { v = newValue } } } }

/// How far a picture is from what was drawn, in dB. Over about 34 text is easy to read.
func sharpness(_ a: CGImage, _ b: CGImage) -> Double {
  let w = 900, h = 580
  func px(_ i: CGImage) -> [UInt8] {
    var d = [UInt8](repeating: 0, count: w * h * 4)
    let c = CGContext(data: &d, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue)!
    c.interpolationQuality = .none
    c.draw(i.cropping(to: CGRect(x: 200, y: 200, width: min(w, i.width - 200), height: min(h, i.height - 200)))!, in: CGRect(x: 0, y: 0, width: w, height: h)); return d
  }
  let x = px(a), y = px(b)
  var s = 0.0
  for i in stride(from: 0, to: x.count, by: 4) { let e = Double(x[i + 2]) - Double(y[i + 2]); s += e * e }
  return 10 * log10(255 * 255 / max(s / Double(w * h), 0.01))
}

@main struct Test {
  @MainActor static func main() async {
    setvbuf(stdout, nil, _IOLBF, 0)
    Tailnet.loopback = true
    let args = CommandLine.arguments
    if args.contains("tempo") { await speed(); exit(0) }
    if args.contains("nur") { exit(0) }
    await rules()
    print(failed == 0 ? "alles gut" : "\(failed) Fehler"); exit(failed == 0 ? 0 : 1)
  }

  @MainActor static func rules() async {
    let book = Notes(), paper = Paper(), hand = HandList(), can = Box(StreamServer.Ability.ready), status = Box(StreamServer.Status())
    let port: UInt16 = 47_901
    let s = StreamServer(book: book, source: paper, hand: hand, port: port, ability: { can.value }, onStatus: { status.value = $0 })
    s.local = "127.0.0.1"; s.start()
    check(await until { status.value.address == "127.0.0.1" }, "hört auf der einen Adresse")
    let key = NoiseXX.Private(), mac = book.me.publicKey.rawRepresentation

    var g = Glass(); g.open(port, key, nil)
    check(await until { g.states == [.unknownDevice] }, "unbekanntes Gerät ohne offene Kopplung: abgewiesen")
    g = Glass(); g.open(port, key, mac)
    check(await until { g.states == [.unknownDevice] }, "auch wenn es den Schlüssel des Mac kennt")

    s.openPairing(); _ = await until { status.value.asks }
    g = Glass(); g.open(port, key, nil)
    check(await until { g.code != nil && status.value.code == g.code }, "Kopplung: auf beiden Seiten derselbe Code")
    g.client?.confirm(name: "Test-iPad")
    await pause(0.3)
    check(book.devices.isEmpty && g.mac == nil, "nur am Gerät bestätigt: nicht gekoppelt")
    s.confirmPairing()
    check(await until { g.mac == mac } && book.devices.map(\.name) == ["Test-iPad"], "am Mac bestätigt: gekoppelt")
    check(await until { !status.value.asks }, "Kopplung danach geschlossen")

    s.openPairing(); _ = await until { status.value.asks }
    let g2 = Glass(); g2.open(port, NoiseXX.Private(), nil)
    _ = await until { g2.code != nil }
    s.closePairing()
    check(await until { g2.states.last == .unknownDevice } && book.devices.count == 1, "am Mac abgelehnt: nicht gekoppelt")
    s.openPairing(); _ = await until { status.value.asks }
    let g3 = Glass(); g3.open(port, NoiseXX.Private(), nil)
    _ = await until { status.value.code != nil }
    s.confirmPairing(); await pause(0.3)
    check(book.devices.count == 1 && g3.mac == nil, "nur am Mac bestätigt: nicht gekoppelt")
    g3.client?.stop()
    check(await until { !status.value.asks && status.value.pairFailed }, "Gerät weg: Kopplung zu")

    g = Glass(); g.open(port, key, Data(repeating: 7, count: 32))
    check(await until { g.end == .otherMac }, "fremder Schlüssel statt des Mac: Gerät bricht ab")

    let before = hand.all.count
    g = Glass(); g.open(port, key, mac)
    check(await until { g.pictures.count > 2 }, "gekoppelt: Bilder kommen an")
    check(status.value.watching == "Test-iPad", "der Mac zeigt an, wer zuschaut")
    check(g.screens.map(\.name) == ["Testbild", "Zweites"] && g.cursors == 1, "Bildschirme mit Namen, Zeigerform")
    await pause(1.5)
    if let t = paper.truth, let p = g.pictures.last { let d = sharpness(t, p.p.image); check(d > 34, "Standbild scharf: \(Int(d)) dB, \(p.p.image.width) × \(p.p.image.height)") }
    g.client?.sendPointer(x: 100, y: 200, buttons: 1); g.client?.sendKey(0x61, down: true); g.client?.sendScroll(RemoteScroll(x: 0, y: -30, phase: .changed), x: 5, y: 6)
    check(await until { hand.all.dropFirst(before).filter { $0 != "letgo" } == ["p100,200,1", "k97,true", "s0,-30"] }, "Eingaben kommen der Reihe nach an")

    g.client?.look(screen: 1, part: CGRect(x: 1000, y: 800, width: 900, height: 500), glass: CGSize(width: 2752, height: 1528))
    check(await until { g.pictures.last.map { $0.p.part.width < 1500 && $0.p.part.contains(CGRect(x: 1000, y: 800, width: 900, height: 500)) } == true }, "gezoomt: nur der sichtbare Teil")
    check(g.pictures.last.map { $0.p.image.width >= Int($0.p.part.width) - 2 } == true, "der Teil in voller Auflösung: \(g.pictures.last?.p.image.width ?? 0)")
    g.client?.look(screen: 2, part: CGRect(x: 0, y: 0, width: 1920, height: 1200), glass: CGSize(width: 2752, height: 2064))
    check(await until { g.pictures.last?.p.screen == 2 }, "anderer Bildschirm")

    can.value = .locked
    check(await until { g.states.last == .locked }, "Mac gesperrt: das Gerät erfährt es")
    check(hand.all.last == "letgo", "gesperrt: gehaltene Tasten losgelassen")
    let locked = hand.all.count, n = g.pictures.count
    g.client?.sendKey(0x62, down: true); await pause(0.5)
    check(hand.all.count == locked && g.pictures.count <= n + 1, "gesperrt: keine Eingaben, keine Bilder")
    can.value = .ready
    check(await until { g.states.last == .ready } , "entsperrt: wieder bereit")
    check(await until { g.pictures.count > n + 2 }, "und Bilder kommen wieder")

    let key2 = NoiseXX.Private(); _ = book.add(PairedDevice(key: key2.publicKey.rawRepresentation, name: "Telefon", since: Date()))
    let h = Glass(); h.open(port, key2, mac)
    check(await until { g.states.last == .replaced && h.pictures.count > 0 }, "zweites Gerät übernimmt, das erste erfährt es")
    s.remove(key2.publicKey.rawRepresentation)
    check(await until { h.end != nil && h.states.last == .stopped && status.value.watching == nil }, "widerrufen: sofort getrennt")
    let h2 = Glass(); h2.open(port, key2, mac)
    check(await until { h2.states == [.unknownDevice] }, "und kommt nicht mehr herein")

    // Rubbish at the door, and nobody else has to wait for it.
    for _ in 0..<5 { let c = NWConnection(host: "127.0.0.1", port: 47_901, using: .tcp); c.start(queue: .main); c.send(content: Data((0..<200).map { _ in UInt8.random(in: 0...255) }), completion: .idempotent) }
    await pause(0.3)
    let way = SlowWay(to: port, delay: 0.03, rate: 5e6)
    g = Glass(); g.open(way.port, key, mac)
    check(await until { g.pictures.count > 2 }, "Unsinn an der Tür stört nicht")
    way.block(true)
    check(await until(9) { g.end == .stalled }, "Strecke klemmt: nach wenigen Sekunden gemeldet")
    s.shutDown()
    g = Glass(); g.open(port, key, mac)
    check(await until { g.end == .notRunning }, "Programm aus: sofort gemeldet")
  }

  /// First picture, a scrolling page, then standing still, on ways like Tailscale's relay.
  @MainActor static func speed() async {
    var port: UInt16 = 47_920
    let ways = [(5.0, 100.0), (50, 10), (150, 5), (300, 2), (500, 1)], only = CommandLine.arguments.last.flatMap(Int.init)
    for (n, (ms, mbit)) in ways.enumerated() where only == nil || n == only {
      port = 47_921 + UInt16(n)
      let book = Notes(), paper = Paper(), key = NoiseXX.Private(), up = Box(false)
      _ = book.add(PairedDevice(key: key.publicKey.rawRepresentation, name: "T", since: Date()))
      let s = StreamServer(book: book, source: paper, hand: HandList(), port: port, ability: { .ready }, onStatus: { up.value = $0.address != nil })
      s.local = "127.0.0.1"; s.start(); _ = await until { up.value }
      let way = SlowWay(to: port, delay: ms / 2000, rate: mbit * 1e6), g = Glass(), t0 = ProcessInfo.processInfo.systemUptime
      g.open(way.port, key, book.me.publicKey.rawRepresentation)
      _ = await until(20) { !g.pictures.isEmpty }
      let first = (g.pictures.first?.at ?? 0) - t0
      await pause(2); paper.scroll(true); await pause(6)
      let n0 = g.pictures.count, b0 = way.bytes; await pause(5)
      let fps = Double(g.pictures.count - n0) / 5, used = Double(way.bytes - b0) * 8 / 5e6, lag = g.reading?.delay ?? 0, aimed = s.rate
      let moving = g.pictures.last.map { "\($0.p.image.width)×\($0.p.image.height)" } ?? "-"
      paper.scroll(false); let stop = ProcessInfo.processInfo.systemUptime
      var sharp = 0.0
      _ = await until(8) { if let t = paper.truth, let p = g.pictures.last, p.p.image.width == t.width { sharp = sharpness(t, p.p.image) }; return sharp > 34 }
      let at = ProcessInfo.processInfo.systemUptime - stop
      print("\(Int(ms)) ms, \(Int(mbit)) Mbit/s: erstes Bild \(String(format: "%.2f", first)) s, Scrollen \(String(format: "%.1f", fps))/s bei \(moving), \(String(format: "%.1f", used)) Mbit/s, Antwort \(Int(lag * 1000)) ms, Ziel \(String(format: "%.1f", aimed / 1e6)), scharf nach \(String(format: "%.1f", at)) s (\(Int(sharp)) dB)")
      g.client?.stop(); s.shutDown(); paper.stop()
    }
  }
}
