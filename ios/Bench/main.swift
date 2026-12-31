// How the Mac's screen feels over a slow way, in numbers: bytes, time to the first picture, from a click to its picture, pictures a
// second. The app's own RFBClient against the test server, as a program for this Mac: no simulator, no window, no login
// (ios/README.md "Measuring the Mac's screen"). `sh Bench/run.sh [ms:mbit …]`
import CoreGraphics
import Foundation
import Network
@testable import Jeff

extension NWListener {
  static func own(_ port: NWEndpoint.Port = .any) throws -> NWListener {
    let p = NWParameters.tcp; p.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: port); return try NWListener(using: p)
  }
}

import ImageIO
func png(_ i: CGImage, _ to: String) { let d = CGImageDestinationCreateWithURL(URL(fileURLWithPath: to) as CFURL, "public.png" as CFString, 1, nil)!; CGImageDestinationAddImage(d, i, nil); CGImageDestinationFinalize(d) }
func now() -> Double { ProcessInfo.processInfo.systemUptime }
func pad(_ s: String, _ n: Int) -> String { s.count >= n ? s : s + String(repeating: " ", count: n - s.count) }

@MainActor final class Eye {
  var picture: RFBClient.Picture?, count = 0, failed: String?
  /// The colour at a place of the desk, as shown.
  func colour(_ at: CGPoint) -> [Int] {
    guard let p = picture else { return [] }
    let k = CGFloat(p.image.width) / p.size.width
    guard let one = p.image.cropping(to: CGRect(x: (at.x * k).rounded(.down), y: (at.y * k).rounded(.down), width: 1, height: 1)) else { return [] }
    var b = [UInt8](repeating: 0, count: 4)
    CGContext(data: &b, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!.draw(one, in: CGRect(x: 0, y: 0, width: 1, height: 1))
    return b.prefix(3).map(Int.init)
  }
  func shows(_ c: CGColor, _ at: CGPoint) -> Bool { let v = colour(at), w = c.components!; return v.count == 3 && zip(v, w).allSatisfy { abs($0 - Int($1 * 255)) < 14 } }
  func wait(_ limit: Double = 60, _ ok: () -> Bool) async -> Double? {
    let t = now()
    while !ok() { if now() - t > limit || failed != nil { return nil }; try? await Task.sleep(for: .milliseconds(4)) }
    return now() - t
  }
}

@MainActor func measure(_ line: Line.Kind, low: Bool) async throws -> String {
  let desk = Desk(); desk.scales = ProcessInfo.processInfo.environment["NOSCALE"] == nil
  var p = FakeMac.Plan(); p.width = UInt16(desk.width); p.height = UInt16(desk.height); p.line = line; p.desk = desk
  let mac = try await FakeMac(p); defer { mac.stop() }
  let eye = Eye()
  let t0 = now()
  let c = Self_client(mac.port, low, eye); defer { c.stop() }
  c.start(MacLogin(user: "alex", password: "geheim"))
  _ = await eye.wait(30) { eye.picture != nil }
  let start = now() - t0
  guard await eye.wait(30, { eye.picture != nil && eye.shows(ink(0.12, 0.12, 0.14), CGPoint(x: 1290, y: 1600)) }) != nil else { return "kein Bild \(eye.failed ?? "")" }
  let first = now() - t0
  _ = await eye.wait(2) { false }
  let firstBytes = mac.delivered
  // Clicks: from the button to the menu on this side.
  var clicks: [Double] = []
  for n in 1...3 {
    c.sendPointer(x: 800, y: 700, buttons: 1); c.sendPointer(x: 800, y: 700, buttons: 0)
    let t = now()
    Task { try? await Task.sleep(for: .milliseconds(line.ms / 2 + 20)); desk.menu(n) }
    guard await eye.wait(12, { eye.shows(Desk.colour(n), CGPoint(x: 806, y: 706)) }) != nil else { clicks.append(12); continue }
    clicks.append(now() - t)
    try await Task.sleep(for: .milliseconds(1300))
  }
  let clickBytes = (mac.delivered - firstBytes) / 3
  // Typing: 8 letters a second for 5 seconds; how long until the last is there.
  var b = mac.delivered, n0 = eye.count
  for n in 0..<40 { c.sendKey(0x6e, down: true); c.sendKey(0x6e, down: false); desk.letter(n); try await Task.sleep(for: .milliseconds(125)) }
  let typed = now()
  let last = CGPoint(x: 240 + 39 * 15 + 1, y: 1501)
  _ = await eye.wait(12) { eye.shows(Desk.colour(39), last) }
  let typing = now() - typed, letterBytes = (mac.delivered - b) / 40, typePictures = Double(eye.count - n0) / 5
  _ = await eye.wait(1) { false }
  // Scrolling a page for 4 seconds, 30 steps a second.
  b = mac.delivered; n0 = eye.count
  let s0 = now()
  for n in 1...120 { desk.scrolled(to: n); let next = s0 + Double(n) / 30 - now(); if next > 0 { try await Task.sleep(for: .seconds(next)) } }
  let during = eye.count - n0, s1 = now()
  let settled = await eye.wait(25) { eye.shows(Desk.colour(120), Desk.scrollMark) } ?? 25
  if let to = ProcessInfo.processInfo.environment["SHOT"], let i = eye.picture?.image { png(i, to) }
  if ProcessInfo.processInfo.environment["DEBUG"] != nil { print(clicks, eye.colour(CGPoint(x: 806, y: 706)), eye.colour(Desk.scrollMark), eye.colour(last)) }
  clicks.sort()
  let f = { (v: Double) in String(format: "%.2f", v) }
  return "| \(pad(line.name, 20)) | \(low ? "ja  " : "nein") | \(pad("\(firstBytes / 1000) kB", 8)) | \(f(first)) s, ab \(f(start)) s | \(f(clicks[1])) s | \(pad("\(clickBytes / 1000) kB", 6)) | \(f(typing)) s (\(String(format: "%.1f", typePictures))/s, \(letterBytes) B) | \(String(format: "%.1f", Double(during) / (s1 - s0)))/s | \(f(settled)) s |"
}

@MainActor func parts() throws {
  let desk = Desk(), w = desk.width, h = desk.height
  let shot = desk.shot()
  for low in [false, true] {
    let z = ZRLEPacker().zrle(shot, w, h, thousands: low), d = try ZRLEDecoder(), f: RFBPixelFormat = low ? .thousands : .fullColor
    var t = now(); let rgba = try d.decode(z, width: w, height: h, format: f); let unpack = now() - t
    var b = try RFBFrameBuffer(width: w, height: h)
    t = now(); try b.applyRGBA(x: 0, y: 0, width: w, height: h, pixels: rgba); let apply = now() - t
    t = now(); let held = b.makeImage(); let make = now() - t
    t = now(); try b.applyRGBA(x: 0, y: 0, width: 8, height: 8, pixels: Data(count: 256)); let copy = now() - t
    t = now(); var s = DisplaySplit(); _ = s.look(at: b.rgba, width: w, height: h); let split = now() - t
    print("ganzes Bild \(w)x\(h), \(low ? "15" : "24") Bit: \(z.count / 1000) kB, entpacken \(Int(unpack * 1000)) ms, eintragen \(Int(apply * 1000)) ms, makeImage \(String(format: "%.1f", make * 1000)) ms, erstes Schreiben danach \(String(format: "%.1f", copy * 1000)) ms, findScreens \(String(format: "%.1f", split * 1000)) ms", held == nil ? "" : "")
  }
}

// `parts`, `head`, or one way: <ms> <mbit> <0|1 sparing>.
let args = Array(CommandLine.arguments.dropFirst())
Tailnet.loopback = true
if args.first == "parts" { try parts() } else if args.first == "head" {
  print("| Strecke | Sparsam | erstes Bild | ganz da, erste Teile | Klick bis Bild | Daten | Tippen: letzter Buchstabe | Scrollen | bis es steht |\n|---|---|---|---|---|---|---|---|---|")
} else if args.count == 3, let ms = Double(args[0]), let mbit = Double(args[1]) {
  print(try await measure(Line.Kind(ms: ms, mbit: mbit), low: args[2] == "1"))
}
exit(0)
