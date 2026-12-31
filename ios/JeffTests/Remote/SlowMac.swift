// The parts that make FakeMac behave like the real thing on a bad day: a way with delay and little room (a Tailscale relay),
// and a desk in 3024 × 1964 that answers requests as macOS' screensharingd does. Read from that program (macOS 27,
// 3.9.8), never tried against a running one: one request is remembered at a time and the last one counts, a whole-picture
// request forgets the changes collected so far, a new scale is told as a new desktop size and forgets the request, and the
// pointer always comes in unscaled pixels.
import CoreGraphics
import CoreText
import Foundation
import Network
import zlib
@testable import Jeff

/// Bytes arrive late and only so many a second. No loss, no jitter: a real relay is worse at times.
final class Line: @unchecked Sendable {
  struct Kind: Sendable { var ms: Double, mbit: Double; var name: String { "\(Int(ms)) ms, \(mbit.formatted()) Mbit/s" } }
  private let c: NWConnection, kind: Kind, q: DispatchQueue
  private var free = DispatchTime.now(), inbox = Data(), over = false, waiter: CheckedContinuation<Void, Never>?
  private(set) var delivered = 0
  /// What a server's socket takes before writing has to wait.
  static let room = 256 * 1024
  private var way: DispatchTimeInterval { .nanoseconds(Int(kind.ms * 500_000)) }
  private func takes(_ n: Int) -> Double { Double(n) * 8 / (kind.mbit * 1_000_000) }

  init(_ c: NWConnection, _ k: Kind, _ q: DispatchQueue) { self.c = c; kind = k; self.q = q; pump() }

  private func pump() {
    c.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [self] d, _, _, _ in
      q.asyncAfter(deadline: .now() + way) { [self] in
        if let d, !d.isEmpty { inbox.append(d) } else { over = true }
        waiter?.resume(); waiter = nil
      }
      if let d, !d.isEmpty { pump() }
    }
  }
  func read(_ most: Int) async throws -> Data {
    while true {
      let (d, end) = q.sync { () -> (Data, Bool) in let d = Data(inbox.prefix(most)); inbox = Data(inbox.dropFirst(d.count)); return (d, over) }
      if !d.isEmpty { return d }
      if end { throw NWError.posix(.ENOTCONN) }
      await withCheckedContinuation { k in q.async { [self] in if inbox.isEmpty, !over { waiter = k } else { k.resume() } } }
    }
  }
  func send(_ d: Data) async throws {
    for from in stride(from: 0, to: d.count, by: 8_192) {
      let piece = Data(d[(d.startIndex + from)..<(d.startIndex + min(from + 8_192, d.count))])
      let behind: Double = q.sync {
        free = max(free, .now()) + takes(piece.count)
        q.asyncAfter(deadline: free + way) { [self] in delivered += piece.count; c.send(content: piece, completion: .contentProcessed { _ in }) }
        return Double(free.uptimeNanoseconds - min(free.uptimeNanoseconds, DispatchTime.now().uptimeNanoseconds)) / 1e9
      }
      let tooMuch = behind - takes(Self.room)
      if tooMuch > 0 { try await Task.sleep(for: .seconds(tooMuch)) }
    }
  }
}

/// In the picture's own colour space: what is drawn is what is on the wire.
func ink(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat) -> CGColor { CGColor(colorSpace: CGColorSpaceCreateDeviceRGB(), components: [r, g, b, 1])! }

/// A made-up desktop: wallpaper, menu bar, an editor full of code, a browser with text and photos, a Dock.
final class Desk: @unchecked Sendable {
  let width: Int, height: Int
  /// Off = a Mac that does not know the message and stays silent about it.
  var scales = true
  /// Hangs up over it instead.
  var hatesScaling = false
  /// Requests that would have wiped out one for a whole part before it was answered.
  private(set) var lost = 0
  private let lock = NSLock()
  private let page: CGContext
  private var dirty: [CGRect] = []
  /// 0 none, 1 changes, 2 everything; and where (in the size that was told last).
  private var asked = 0, region = CGRect.zero, scale = 1.0, told = 1.0
  private(set) var sentPixels = 0, answers = 0, wholes = 0
  private var thousands = false
  private var wake: CheckedContinuation<Void, Never>?

  init(width: Int = 3024, height: Int = 1964) {
    self.width = width; self.height = height
    page = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
                     bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
    page.translateBy(x: 0, y: CGFloat(height)); page.scaleBy(x: 1, y: -1)
    draw()
  }

  // MARK: What is on it

  private func grey(_ v: CGFloat) -> CGColor { ink(v, v, v) }
  func text(_ s: String, _ x: CGFloat, _ y: CGFloat, _ size: CGFloat, _ colour: CGColor, mono: Bool = false) {
    let f = CTFontCreateWithName((mono ? "Menlo" : "Helvetica Neue") as CFString, size, nil)
    let l = CTLineCreateWithAttributedString(NSAttributedString(string: s, attributes: [.init(kCTFontAttributeName as String): f, .init(kCTForegroundColorAttributeName as String): colour]))
    page.saveGState(); page.textMatrix = CGAffineTransform(scaleX: 1, y: -1); page.textPosition = CGPoint(x: x, y: y + size); CTLineDraw(l, page); page.restoreGState()
  }
  private func fill(_ r: CGRect, _ c: CGColor) { page.setFillColor(c); page.fill(r) }
  /// Something like a photo: soft shapes with grain.
  private func photo(_ r: CGRect, seed: UInt64) {
    var g = seed
    func next() -> Double { g = g &* 6364136223846793005 &+ 1442695040888963407; return Double(g >> 40) / Double(1 << 24) }
    let w = Int(r.width) / 2, h = Int(r.height) / 2
    var p = [UInt8](repeating: 255, count: w * h * 4)
    let a = next() * 6, b = next() * 6
    for y in 0..<h { for x in 0..<w {
      let u = Double(x) / Double(w), v = Double(y) / Double(h), n = next() * 10 - 5
      let base = 128 + 70 * sin(u * 5 + a) * cos(v * 4 + b) + 30 * sin((u + v) * 11)
      p[(y * w + x) * 4] = UInt8(clamping: Int(base * 0.7 + 60 * v + n)); p[(y * w + x) * 4 + 1] = UInt8(clamping: Int(base + n)); p[(y * w + x) * 4 + 2] = UInt8(clamping: Int(base * 1.1 + 40 * u + n))
    } }
    let i = p.withUnsafeMutableBytes { CGContext(data: $0.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!.makeImage()! }
    page.draw(i, in: r)
  }
  static let editor = CGRect(x: 120, y: 120, width: 1560, height: 1500), browser = CGRect(x: 1300, y: 260, width: 1600, height: 1420)
  private static let words = "let func return guard struct private session picture width height request update region scale buffer count while pointer button area zoom client server frame lock state image layer point await throws".split(separator: " ")
  private func code(_ r: CGRect, from: Int) {
    page.saveGState(); page.clip(to: r); fill(r, ink(0.12, 0.12, 0.14))
    let inks = [ink(0.98, 0.42, 0.67), ink(0.85, 0.86, 0.88), ink(0.55, 0.85, 0.78), ink(0.98, 0.80, 0.45)]
    for row in 0..<Int(r.height / 36 + 1) {
      var g = UInt64(row + from) &* 2654435761, x = r.minX + 90 + CGFloat((row + from) % 4) * 40
      text("\(row + from)", r.minX + 16, r.minY + CGFloat(row) * 36, 24, grey(0.45), mono: true)
      for n in 0..<(3 + Int(g >> 7) % 7) { g = g &* 6364136223846793005 &+ 1; let w = String(Self.words[Int(g >> 33) % Self.words.count]); text(w, x, r.minY + CGFloat(row) * 36, 24, inks[(Int(g >> 40) + n) % 4], mono: true); x += CGFloat(w.count + 1) * 14.5 }
    }
    page.restoreGState()
  }
  private func article(_ r: CGRect, from: Int) {
    page.saveGState(); page.clip(to: r); fill(r, grey(1))
    for row in 0..<Int(r.height / 40 + 2) {
      let n = row + from
      if n % 24 < 9 { if n % 24 == 0 || row == 0 { photo(CGRect(x: r.minX + 80, y: r.minY + CGFloat(row - n % 24) * 40 + 12, width: 900, height: 336), seed: UInt64(n / 24 + 3)) }; continue }
      var g = UInt64(n) &* 2654435761, s = ""
      while s.count < 88 { g = g &* 6364136223846793005 &+ 1; s += Self.words[Int(g >> 33) % Self.words.count] + " " }
      text(s, r.minX + 80, r.minY + CGFloat(row) * 40, 28, grey(0.15))
    }
    page.restoreGState()
  }
  private func draw() {
    let w = CGFloat(width), h = CGFloat(height)
    photo(CGRect(x: 0, y: 0, width: w, height: h), seed: 1)
    fill(CGRect(x: 0, y: 0, width: w, height: 48), grey(0.93)); text("Finder    Ablage    Bearbeiten    Darstellung    Gehe zu    Fenster    Hilfe", 60, 8, 26, grey(0.1))
    for (r, title) in [(Self.editor, "RFBClient.swift"), (Self.browser, "Artikel")] { fill(r, grey(0.86)); text(title, r.midX - 100, r.minY + 10, 26, grey(0.2)); fill(r.insetBy(dx: 1, dy: 1).offsetBy(dx: 0, dy: 56), grey(1)) }
    code(Self.editor.divided(atDistance: 56, from: .minYEdge).remainder, from: 1)
    article(Self.browser.divided(atDistance: 56, from: .minYEdge).remainder, from: 0)
    fill(CGRect(x: 700, y: h - 150, width: 1620, height: 130), grey(0.8))
    for i in 0..<12 { photo(CGRect(x: 730 + CGFloat(i) * 130, y: h - 138, width: 104, height: 104), seed: UInt64(i + 40)) }
  }

  /// `area` in pixels of the desk, from the top.
  func change(_ area: CGRect, _ f: (CGContext) -> Void) {
    lock.withLock { f(page); dirty.append(area) }
    poke()
  }
  static let mark = CGPoint(x: 800, y: 700)
  /// A click opens a menu; its colour tells which click it was.
  func menu(_ n: Int) {
    let r = CGRect(x: Self.mark.x, y: Self.mark.y, width: 460, height: 640)
    change(r) { _ in
      fill(r, Self.colour(n)); for i in 0..<14 { text("Menüpunkt \(n) \(i) ausführen", r.minX + 40, r.minY + 40 + CGFloat(i) * 42, 26, grey(0.1)) }
    }
  }
  static func colour(_ n: Int) -> CGColor { ink([0.95, 0.55, 0.75][n % 3], [0.6, 0.95, 0.75][n % 3], [0.7, 0.8, 0.25][n % 3]) }
  /// One typed letter.
  func letter(_ n: Int) {
    let r = CGRect(x: 240 + CGFloat(n % 60) * 15, y: 1500, width: 15, height: 34)
    change(r) { _ in fill(r, Self.colour(n)); text("n", r.minX, r.minY, 24, grey(0.1), mono: true) }
  }
  func scrolled(to row: Int) {
    let r = Self.browser.divided(atDistance: 56, from: .minYEdge).remainder
    change(r) { _ in article(r, from: row); fill(CGRect(x: r.minX + 4, y: r.minY + 4, width: 60, height: 60), Self.colour(row)) }
  }
  static let scrollMark = CGPoint(x: browser.minX + 30, y: browser.minY + 90)

  // MARK: Answering

  private func poke() { let w = lock.withLock { defer { wake = nil }; return wake }; w?.resume() }

  func serve(first: Data, read: @escaping @Sendable (Int) async throws -> Data, write: @escaping @Sendable (Data) async throws -> Void, heard: @escaping @Sendable (Data) -> Void) async throws {
    lock.withLock { thousands = first[first.startIndex + 4] == 16; asked = 0; scale = 1; told = 1; dirty = [] }
    let out = ZRLEPacker()
    let answering = Task { while !Task.isCancelled { try await answer(out, write) } }
    defer { answering.cancel(); poke() }
    while true {
      var m = try await read(1)
      switch m[0] {
      case 0: m += try await read(19); lock.withLock { thousands = m[4] == 16 }
      case 3:
        m += try await read(9)
        let v = try stride(from: 2, to: 10, by: 2).map { Double(try m.uint16BE(at: $0)) }
        lock.withLock { region = CGRect(x: v[0], y: v[1], width: v[2], height: v[3]); if asked == 2, m[1] != 0 { lost += 1 }; asked = m[1] == 0 ? 2 : 1; if asked == 2 { dirty = []; wholes += 1 } }
        poke()
      case 4: m += try await read(7)
      case 5: m += try await read(5)
      case 8:
        m += try await read(9)
        if hatesScaling { throw NWError.posix(.EINVAL) }
        let s = Double(bitPattern: m.dropFirst(2).reduce(UInt64(0)) { $0 << 8 | UInt64($1) })
        if scales { guard s > 0, s <= 1 else { throw NWError.posix(.EINVAL) }; lock.withLock { scale = s }; poke() }
      case 23: m += try await read(57)
      default: throw NWError.posix(.EINVAL)
      }
      heard(m)
    }
  }

  private func scaled(_ v: Int) -> UInt16 { UInt16((Double(v) * scale).rounded()) }

  private func answer(_ out: ZRLEPacker, _ write: (Data) async throws -> Void) async throws {
    enum Step { case wait, size(Data), picture([(CGRect, Data)]) }
    let step: Step = lock.withLock {
      if scale != told { told = scale; asked = 0; return .size(FakeMac.update([FakeMac.rect(0, 0, scaled(width), scaled(height), -223)])) }
      guard asked > 0 else { return .wait }
      let s = CGFloat(scale), bounds = CGRect(x: 0, y: 0, width: Int(scaled(width)), height: Int(scaled(height)))
      let want = region.intersection(bounds)
      var rects = asked == 2 ? [want] : Self.merged(dirty).map { r in CGRect(x: r.minX * s, y: r.minY * s, width: r.width * s, height: r.height * s).integral.intersection(want) }.filter { $0.width >= 1 && $0.height >= 1 }
      guard !rects.isEmpty else { return .wait }
      dirty = []; asked = 0
      // In strips, as the Mac sends a tall change.
      rects = rects.flatMap { r in stride(from: r.minY, to: r.maxY, by: 256).map { CGRect(x: r.minX, y: $0, width: r.width, height: min(256, r.maxY - $0)) } }
      answers += 1; sentPixels += rects.reduce(0) { $0 + Int($1.width * $1.height) }
      return .picture(rects.map { ($0, pixels($0)) })
    }
    switch step {
    case .wait: await withCheckedContinuation { k in
      let now = lock.withLock { () -> Bool in if (asked > 0 && (asked == 2 || !dirty.isEmpty)) || scale != told { return true }; wake = k; return false }
      if now { k.resume() }
    }
      try Task.checkCancellation()
    case .size(let d): try await write(d)
    case .picture(let parts):
      var head = Data([0, 0]); head.appendUInt16BE(UInt16(parts.count))
      try await write(head)
      for (r, p) in parts {
        let z = out.zrle(p, Int(r.width), Int(r.height), thousands: lock.withLock { thousands })
        var b = Data(); b.appendUInt32BE(UInt32(z.count)); b.append(z)
        try await write(FakeMac.rect(UInt16(r.minX), UInt16(r.minY), UInt16(r.width), UInt16(r.height), 16, b))
      }
    }
  }
  private static func merged(_ d: [CGRect]) -> [CGRect] {
    var out: [CGRect] = []
    for r in d { if let i = out.firstIndex(where: { $0.insetBy(dx: -32, dy: -32).intersects(r) }) { out[i] = out[i].union(r) } else { out.append(r) } }
    return out
  }

  func shot() -> Data { lock.withLock { pixels(CGRect(x: 0, y: 0, width: width, height: height)) } }
  /// B G R X of one part in the size asked for.
  private func pixels(_ r: CGRect) -> Data {
    let w = Int(r.width), h = Int(r.height)
    var d = Data(count: w * h * 4)
    d.withUnsafeMutableBytes { p in
      if told == 1 {
        let from = page.data!, row = page.bytesPerRow
        for y in 0..<h { memcpy(p.baseAddress! + y * w * 4, from + (Int(r.minY) + y) * row + Int(r.minX) * 4, w * 4) }
      } else {
        let c = CGContext(data: p.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: page.bitmapInfo.rawValue)!
        c.interpolationQuality = .medium
        let all = CGSize(width: Double(scaled(width)), height: Double(scaled(height)))
        c.draw(page.makeImage()!, in: CGRect(x: -r.minX, y: -(all.height - r.maxY), width: all.width, height: all.height))
      }
    }
    return d
  }
}

/// ZRLE as a server writes it, one zlib stream for the whole connection, deflate level 1 like the Mac's.
final class ZRLEPacker: @unchecked Sendable {
  private var z = z_stream()
  init() { deflateInit_(&z, 1, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) }
  deinit { deflateEnd(&z) }

  func zrle(_ bgrx: Data, _ w: Int, _ h: Int, thousands: Bool) -> Data {
    var plain = [UInt8](); plain.reserveCapacity(w * h * 3 + 4096)
    let size = thousands ? 2 : 3
    @inline(__always) func put(_ v: UInt32) { plain.append(UInt8(v & 255)); plain.append(UInt8(v >> 8 & 255)); if size == 3 { plain.append(UInt8(v >> 16 & 255)) } }
    bgrx.withUnsafeBytes { raw in
      let p = raw.bindMemory(to: UInt32.self)
      @inline(__always) func at(_ x: Int, _ y: Int) -> UInt32 {
        let v = p[y * w + x]
        return thousands ? (v >> 3 & 31) | (v >> 11 & 31) << 5 | (v >> 19 & 31) << 10 : v & 0xff_ffff
      }
      for ty in stride(from: 0, to: h, by: 64) { for tx in stride(from: 0, to: w, by: 64) {
        let tw = min(64, w - tx), th = min(64, h - ty)
        var palette: [UInt32] = [], many = false
        scan: for y in ty..<(ty + th) { for x in tx..<(tx + tw) { let v = at(x, y); if palette.last != v, !palette.contains(v) { palette.append(v); if palette.count > 16 { many = true; break scan } } } }
        if many { plain.append(0); for y in ty..<(ty + th) { for x in tx..<(tx + tw) { put(at(x, y)) } } }
        else if palette.count == 1 { plain.append(1); put(palette[0]) }
        else {
          plain.append(UInt8(palette.count)); palette.forEach(put)
          let bits = palette.count == 2 ? 1 : palette.count <= 4 ? 2 : 4
          for y in ty..<(ty + th) {
            var byte = 0, n = 0
            for x in tx..<(tx + tw) { byte = byte << bits | palette.firstIndex(of: at(x, y))!; n += bits; if n == 8 { plain.append(UInt8(byte)); byte = 0; n = 0 } }
            if n > 0 { plain.append(UInt8(byte << (8 - n))) }
          }
        }
      } }
    }
    var out = [UInt8](repeating: 0, count: plain.count + plain.count / 8 + 1_024)
    let room = out.count
    plain.withUnsafeMutableBufferPointer { i in out.withUnsafeMutableBufferPointer { o in
      z.next_in = i.baseAddress; z.avail_in = uInt(i.count); z.next_out = o.baseAddress; z.avail_out = uInt(room)
      _ = deflate(&z, Z_SYNC_FLUSH)
    } }
    return Data(out[0..<(room - Int(z.avail_out))])
  }
}
