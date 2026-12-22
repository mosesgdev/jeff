// Measuring the app's speed (docs/ios-tempo.md): off unless the launch argument `-JeffPerf YES` is set (Simulator,
// screenshots, Instruments). Then every request, decode, live event and stutter is logged as one line under
// subsystem dev.mosesgdev.jeff, category perf (`log stream --predicate 'category == "perf"'`), and the same spans
// show as signposts in Instruments (Points of Interest). Costs nothing when off.
import Foundation
import os
import QuartzCore
#if canImport(UIKit)
import UIKit
#endif

enum Perf {
  nonisolated(unsafe) static let on = UserDefaults.standard.bool(forKey: "JeffPerf")
  static let log = Logger(subsystem: "dev.mosesgdev.jeff", category: "perf")
  static let signposter = OSSignposter(subsystem: "dev.mosesgdev.jeff", category: .pointsOfInterest)

  /// When the process started (the kernel's clock), so "since launch" includes what happens before main.
  static let launch: Double = {
    var info = kinfo_proc(), size = MemoryLayout<kinfo_proc>.size
    var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
    guard sysctl(&mib, 4, &info, &size, nil, 0) == 0 else { return Date().timeIntervalSince1970 }
    let t = info.kp_proc.p_un.__p_starttime
    return Double(t.tv_sec) + Double(t.tv_usec) / 1_000_000
  }()
  static func sinceLaunch() -> Double { (Date().timeIntervalSince1970 - launch) * 1000 }

  /// One line: what, how long, and anything else worth counting (bytes, rows).
  static func note(_ what: String, ms: Double, _ extra: String = "") {
    guard on else { return }
    log.notice("perf \(what, privacy: .public) \(ms, format: .fixed(precision: 1))ms \(Thread.isMainThread ? "main" : "bg", privacy: .public) \(extra, privacy: .public) @\(sinceLaunch(), format: .fixed(precision: 0))")
  }
  static func mark(_ what: String) {
    guard on else { return }
    log.notice("perf mark \(what, privacy: .public) @\(sinceLaunch(), format: .fixed(precision: 0))")
  }

  @MainActor static func measure(_ what: String, _ extra: @autoclosure () -> String = "", _ body: () async -> Void) async {
    guard on else { return await body() }
    let t = CACurrentMediaTime()
    await body()
    note(what, ms: (CACurrentMediaTime() - t) * 1000, extra())
  }

  @discardableResult
  static func measure<T>(_ what: String, _ extra: @autoclosure () -> String = "", _ body: () throws -> T) rethrows -> T {
    guard on else { return try body() }
    let id = signposter.makeSignpostID()
    let st = signposter.beginInterval("span", id: id, "\(what, privacy: .public)")
    let t = CACurrentMediaTime()
    defer {
      signposter.endInterval("span", st)
      note(what, ms: (CACurrentMediaTime() - t) * 1000, extra())
    }
    return try body()
  }
}

#if canImport(UIKit)
/// Frames the main thread missed: a display link that adds up how late each frame came (Apple's hitch time),
/// reported once a second while there were any. Only with Perf on.
@MainActor final class HitchMeter: NSObject {
  static let shared = HitchMeter()
  private var link: CADisplayLink?
  private var last: CFTimeInterval = 0
  private var window: CFTimeInterval = 0
  private var hitch: Double = 0, frames = 0, late = 0

  func start() {
    guard Perf.on, link == nil else { return }
    let l = CADisplayLink(target: self, selector: #selector(tick(_:)))
    l.add(to: .main, forMode: .common)
    link = l
    // Time in the background is no stutter: start counting afresh when the app is back.
    for n in [UIApplication.willResignActiveNotification, UIApplication.didBecomeActiveNotification] {
      NotificationCenter.default.addObserver(forName: n, object: nil, queue: .main) { _ in
        MainActor.assumeIsolated { HitchMeter.shared.reset() }
      }
    }
  }
  func reset() { last = 0; hitch = 0; frames = 0; late = 0 }

  @objc private func tick(_ l: CADisplayLink) {
    let now = l.timestamp, frame = l.targetTimestamp - l.timestamp
    defer { last = now }
    guard last > 0, frame > 0 else { window = now; return }
    let dt = now - last
    frames += 1
    if dt > frame * 1.5 { hitch += (dt - frame) * 1000; late += 1 }
    if now - window >= 1 {
      if late > 0 { Perf.log.notice("perf hitch \(self.hitch, format: .fixed(precision: 0))ms in \((now - self.window) * 1000, format: .fixed(precision: 0))ms late=\(self.late) frames=\(self.frames) @\(Perf.sinceLaunch(), format: .fixed(precision: 0))") }
      window = now; hitch = 0; frames = 0; late = 0
    }
  }
}
#endif
