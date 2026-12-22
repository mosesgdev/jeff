// Waypoints of a voice call on the watch, kept on disk so a crash still leaves them behind (Release builds too):
// the audio route and sample rates, engine running or not, duplex, frames received / played / dropped, configuration
// changes and interruptions, the last steps, and, after a crash, its reason (an uncaught Objective-C exception or the
// signal). Never words of the conversation, never tokens.
//
// When a call ends the report goes to the iPhone (WatchRequest.callReport) and from there into mini1's log as
// `[watch-call N] watch report {...}`. A call that never ended (the app crashed or the system killed it) is found at
// the next start and sent then, marked as such. A report stays on disk until the iPhone confirmed it.
//
// Thread-safe (the audio thread, WatchConnectivity's queue and the main actor all write here). The crash handlers
// only write bytes to a file opened beforehand.
import Foundation

enum CallDiag {
  private static let lock = NSLock()
  nonisolated(unsafe) private static var dirURL: URL = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("call-diag", isDirectory: true)
  nonisolated(unsafe) private static var current: Report?
  nonisolated(unsafe) private static var lastWrite = Date.distantPast

  /// One call's report. Steps are short codes with the time since the call began.
  struct Report: Codable, Equatable {
    var call: UInt32
    var build = ""
    var os = ""
    var began = Date()
    var end: String?
    var facts: [String: String] = [:]
    var counts: [String: Int] = [:]
    var steps: [String] = []
    var last = ""
    var crash: String?
  }

  static let maxSteps = 60

  /// Tests point this somewhere else.
  static func use(_ dir: URL) { lock.lock(); dirURL = dir; current = nil; lock.unlock() }
  static var dir: URL { lock.lock(); defer { lock.unlock() }; return dirURL }

  private static var openFile: URL { dir.appendingPathComponent("open.json") }
  private static var crashFile: URL { dir.appendingPathComponent("crash.txt") }
  private static func pendingFile(_ call: UInt32) -> URL { dir.appendingPathComponent("report-\(call).json") }

  // MARK: a call

  static func begin(_ call: UInt32) {
    var r = Report(call: call)
    let info = Bundle.main.infoDictionary
    r.build = "\(info?["CFBundleShortVersionString"] as? String ?? "?") (\(info?["CFBundleVersion"] as? String ?? "?"))"
    r.os = ProcessInfo.processInfo.operatingSystemVersionString
    lock.lock(); current = r; lock.unlock()
    // A crash file from before belongs to no call now.
    truncateCrashFile()
    mark("begin")
  }

  /// A step ("engine started", "config change, running no"). Written at once: the last one before a crash counts.
  static func mark(_ step: String) {
    lock.lock()
    guard var r = current else { lock.unlock(); return }
    let ms = Int(Date().timeIntervalSince(r.began) * 1000)
    r.steps.append("\(ms) \(step)")
    if r.steps.count > maxSteps { r.steps.removeFirst(r.steps.count - maxSteps) }
    r.last = step
    current = r
    lock.unlock()
    save()
  }

  /// A fact about the call (route, rates, duplex). Saved with the next step or count.
  static func fact(_ key: String, _ value: String) {
    lock.lock(); current?.facts[key] = value; lock.unlock()
  }

  /// The latest counts (frames received, played, …); saved at most once a second.
  static func counts(_ c: [String: Int]) {
    lock.lock()
    guard current != nil else { lock.unlock(); return }
    current?.counts = c
    let due = Date().timeIntervalSince(lastWrite) >= 1
    lock.unlock()
    if due { save() }
  }

  /// The call is over: its report waits to be sent (and is returned).
  @discardableResult static func end(_ by: String) -> Report? {
    lock.lock()
    guard var r = current else { lock.unlock(); return nil }
    current = nil
    r.end = by
    lock.unlock()
    store(r)
    try? FileManager.default.removeItem(at: openFile)
    return r
  }

  // MARK: after a crash

  /// At launch: a call still open on disk never ended (the app crashed or was killed). Its report is completed
  /// with the crash reason, if one was caught, and waits to be sent.
  static func recover() {
    let fm = FileManager.default
    guard let d = try? Data(contentsOf: openFile), var r = try? JSONDecoder().decode(Report.self, from: d) else { return }
    let reason = (try? String(contentsOf: crashFile, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    r.crash = reason.isEmpty ? "kein Absturzgrund gefangen (vom System beendet: Speicher, Watchdog, oder ein Absturz ohne Signal)" : reason
    r.end = "App beendet mitten im Gespräch"
    store(r)
    try? fm.removeItem(at: openFile)
    truncateCrashFile()
  }

  /// Reports that wait for the iPhone, oldest first.
  static func pending() -> [Report] {
    let files = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
    return files.filter { $0.lastPathComponent.hasPrefix("report-") }
      .compactMap { (try? Data(contentsOf: $0)).flatMap { try? JSONDecoder().decode(Report.self, from: $0) } }
      .sorted { $0.began < $1.began }
  }

  /// The iPhone took it: gone from disk.
  static func delivered(_ call: UInt32) { try? FileManager.default.removeItem(at: pendingFile(call)) }

  /// JSON for the server's log (one line).
  static func json(_ r: Report) -> String {
    var o: [String: Any] = ["build": r.build, "os": r.os, "end": r.end ?? "?", "last": r.last, "steps": r.steps, "facts": r.facts, "counts": r.counts]
    if let c = r.crash { o["crash"] = c }
    let d = (try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys])) ?? Data()
    return String(decoding: d, as: UTF8.self)
  }

  // MARK: files

  private static func save() {
    lock.lock()
    let r = current
    lastWrite = Date()
    lock.unlock()
    guard let r, let d = try? JSONEncoder().encode(r) else { return }
    ensureDir()
    try? d.write(to: openFile, options: .atomic)
  }

  private static func store(_ r: Report) {
    guard let d = try? JSONEncoder().encode(r) else { return }
    ensureDir()
    try? d.write(to: pendingFile(r.call), options: .atomic)
    // Never more than a few waiting (a watch that never reaches the iPhone).
    let old = pending()
    for x in old.dropLast(5) { delivered(x.call) }
  }

  private static func ensureDir() { try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true) }

  // MARK: crash handlers

  nonisolated(unsafe) private static var crashFD: Int32 = -1
  nonisolated(unsafe) private static var sigBuf: UnsafeMutablePointer<UInt8>?
  nonisolated(unsafe) private static var installed = false
  nonisolated(unsafe) private static var crashPath = ""

  /// Once at launch, after `recover()`: an uncaught Objective-C exception (AVAudioEngine throws those, Swift cannot
  /// catch them) and a fatal signal leave their reason in crash.txt; the crash itself goes on as before.
  static func installCrashHandlers() {
    lock.lock(); defer { lock.unlock() }
    guard !installed else { return }
    installed = true
    try? FileManager.default.createDirectory(at: dirURL, withIntermediateDirectories: true)
    crashPath = dirURL.appendingPathComponent("crash.txt").path
    crashFD = open(crashPath, O_WRONLY | O_CREAT | O_TRUNC, 0o644)
    let b = UnsafeMutablePointer<UInt8>.allocate(capacity: 16)
    for (i, c) in Array("signal 00\n".utf8).enumerated() { b[i] = c }
    sigBuf = b
    NSSetUncaughtExceptionHandler { e in CallDiag.exception(e) }
    for s in [SIGABRT, SIGSEGV, SIGBUS, SIGILL, SIGTRAP, SIGFPE] {
      signal(s) { sig in CallDiag.signalled(sig) }
    }
  }

  static func exception(_ e: NSException) {
    let text = "Objective-C exception \(e.name.rawValue): \(e.reason ?? "")".prefix(300) + "\n"
    let bytes = Array(text.utf8)
    guard crashFD >= 0 else { return }
    _ = bytes.withUnsafeBytes { write(crashFD, $0.baseAddress, $0.count) }
  }

  /// Signal context: only a write of bytes prepared beforehand, then the default action.
  static func signalled(_ sig: Int32) {
    if crashFD >= 0, let b = sigBuf {
      b[7] = UInt8(48 + (sig / 10) % 10)
      b[8] = UInt8(48 + sig % 10)
      _ = write(crashFD, b, 10)
    }
    signal(sig, SIG_DFL)
    raise(sig)
  }

  private static func truncateCrashFile() {
    lock.lock(); let fd = crashFD, path = crashPath; lock.unlock()
    if fd >= 0 && path == crashFile.path { _ = ftruncate(fd, 0); _ = lseek(fd, 0, SEEK_SET) }
    else { try? FileManager.default.removeItem(at: crashFile) }
  }

  #if DEBUG
  /// Tests: what a crash handler would have left.
  static func simulateCrashReason(_ text: String) {
    ensureDir()
    try? Data(text.utf8).write(to: crashFile)
  }
  static var openReport: Report? { lock.lock(); defer { lock.unlock() }; return current }
  #endif
}
