// Dictation in every composer (Views/DictationBar.swift): Alex speaks, mini1 writes it down (POST /api/voice/transcribe,
// whisper.cpp, no key), the words land in the field and he sends himself. Nothing here ever sends a message.
//
// Nothing spoken gets lost: a recording is a file of its own (ADTS AAC: readable also when the app is killed in the
// middle) with a small JSON beside it, and both stay until its text is in the field or Alex discards it. A recording
// belongs to the place it was spoken in (`place`: a session, a Buzz channel, a mail thread); its text only ever goes into
// a composer of that place, also when he left meanwhile and comes back later.
@preconcurrency import AVFoundation
import Observation
import UIKit

/// One thing Alex spoke, from the tap on the microphone until its text is in the field.
struct Take: Identifiable, Codable, Equatable, Sendable {
  enum Phase: Codable, Equatable, Sendable {
    case recording, writing
    /// Kept, with what went wrong.
    case failed(String)
    /// Written down, waiting for its composer.
    case written(String)
  }
  let id: UUID
  var place: String
  let at: Date
  /// Where the cursor stood (UTF-16), nil = at the end.
  var cursor: Int?
  var seconds: Double = 0
  var phase: Phase
}

/// The microphone: starts and stops in order, also when the taps come faster than the audio system.
protocol DictationMic: AnyObject, Sendable {
  func start(_ url: URL) async throws
  /// 0…1
  func level() async -> Double
  /// Finishes the file and frees the audio session (music goes on). Never fails.
  func stop() async
}

/// Who uses the audio right now: a call (GPT Live here, or the watch's) and dictation keep out of each other's way.
@MainActor @Observable final class AudioUse {
  static let shared = AudioUse()
  private(set) var live = false
  /// A call on the watch runs through this iPhone (Core/WatchCall.swift).
  var watch = false { didSet { if watch, !oldValue { Dictation.shared.finish() } } }
  private var gen = 0
  var call: Bool { live || watch }

  func liveBegins() { gen += 1; live = true }
  /// WebRTC lets go of the audio session a moment after hanging up.
  func liveEnds() {
    let g = gen
    Task { try? await Task.sleep(for: .milliseconds(700)); if g == gen { live = false } }
  }
}

@MainActor @Observable final class Dictation {
  static let shared = Dictation()

  /// A short word above the composer it concerns, gone with the next tap.
  enum Notice: Equatable { case denied, text(String) }

  private(set) var takes: [Take] = []
  private(set) var notice: (place: String, what: Notice)?
  /// When the running recording really started (nil while the microphone opens).
  private(set) var began: Date?
  /// The last levels, 0…1, the newest at the end.
  private(set) var levels: [Double] = []
  static let levelStep = 0.08

  @ObservationIgnored private let mic: any DictationMic
  @ObservationIgnored private let dir: URL
  @ObservationIgnored private let write: @Sendable (URL) async throws -> String
  @ObservationIgnored private let allowed: @Sendable () async -> Bool
  /// The microphone's starts and stops, one after the other.
  @ObservationIgnored private var line: Task<Void, Never>?
  @ObservationIgnored private var meter: Task<Void, Never>?
  @ObservationIgnored private var writing: [UUID: Task<Void, Never>] = [:]
  @ObservationIgnored private var asking = false
  /// Failed while the app was in the background: tried once more when Alex is back.
  @ObservationIgnored private var later: Set<UUID> = []
  @ObservationIgnored private var watching: [any NSObjectProtocol] = []

  init(mic: any DictationMic = PhoneMic(),
       dir: URL = URL.applicationSupportDirectory.appending(path: "Diktate"),
       allowed: @escaping @Sendable () async -> Bool = { await AVAudioApplication.requestRecordPermission() },
       write: @escaping @Sendable (URL) async throws -> String = { try await Dictation.transcribe($0) }) {
    self.mic = mic; self.dir = dir; self.allowed = allowed; self.write = write
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    var d = dir, v = URLResourceValues()
    v.isExcludedFromBackup = true
    try? d.setResourceValues(v)
    load()
    watch()
  }

  // MARK: What a composer asks

  /// Recording or being written down in this place.
  func active(_ place: String) -> Take? { takes.last { $0.place == place && ($0.phase == .recording || $0.phase == .writing) } }
  func kept(_ place: String) -> [Take] { takes.filter { if case .failed = $0.phase { $0.place == place } else { false } } }
  func ready(_ place: String) -> [Take] { takes.filter { if case .written = $0.phase { $0.place == place } else { false } } }
  func notice(_ place: String) -> Notice? { notice?.place == place ? notice?.what : nil }
  private var recording: Take? { takes.first { $0.phase == .recording } }

  // MARK: What Alex does

  func start(_ place: String, cursor: Int?) {
    guard recording == nil, !asking, active(place) == nil, !AudioUse.shared.call else { return }
    notice = nil
    asking = true
    Task {
      let ok = await allowed()
      asking = false
      guard ok else { notice = (place, .denied); return }
      guard recording == nil, active(place) == nil, !AudioUse.shared.call else { return }
      begin(place, cursor)
    }
  }

  private func begin(_ place: String, _ cursor: Int?) {
    let t = Take(id: UUID(), place: place, at: .now, cursor: cursor, phase: .recording)
    takes.append(t)
    save(t)
    levels = []; began = nil
    // Five minutes of talking without a touch would lock the screen, and that ends a recording.
    UIApplication.shared.isIdleTimerDisabled = true
    let mic = mic, url = file(t.id)
    next { [weak self] in
      // Cancelled or finished before the microphone was open.
      guard self?.phase(t.id) == .recording else { return }
      do { try await mic.start(url) } catch {
        await mic.stop()
        guard let self, self.phase(t.id) != nil else { return }
        let place = self.place(t.id) ?? place
        self.remove(t.id); self.rest()
        self.notice = (place, .text("Das Mikrofon ist gerade belegt. Versuch es gleich noch einmal."))
        return
      }
      guard let self, self.phase(t.id) == .recording else { return }
      self.began = .now
      self.measure()
    }
  }

  /// Ends the recording and has it written down; also what an interruption, leaving the chat or a call does.
  func finish() {
    guard let t = recording else { return }
    change(t.id) { $0.seconds = began.map { Date.now.timeIntervalSince($0) } ?? 0; $0.phase = .writing }
    rest()
    let mic = mic
    next { await mic.stop() }
    writeDown(t.id)
  }

  /// Leaves the place: what is being recorded there ends and is kept.
  func leave(_ place: String) {
    if recording?.place == place { finish() }
    if notice?.place == place { notice = nil }
  }

  /// "Abbrechen": a recording is thrown away; one being written down stays, to try again or discard.
  func cancel(_ id: UUID) {
    switch phase(id) {
    case .recording:
      rest()
      takes.removeAll { $0.id == id }
      let mic = mic
      next { [weak self] in await mic.stop(); self?.erase(id) }
    case .writing:
      change(id) { $0.phase = .failed("Abgebrochen. Deine Aufnahme ist noch da.") }
      writing.removeValue(forKey: id)?.cancel()
    default: break
    }
  }

  func retry(_ id: UUID) {
    guard case .failed = phase(id) else { return }
    change(id) { $0.phase = .writing }
    writeDown(id)
  }

  func discard(_ id: UUID) { remove(id) }
  func dismissNotice() { notice = nil }

  /// The composer has the text in its field: only now the recording goes.
  func taken(_ id: UUID) { remove(id) }

  /// A new conversation got its session: what Alex is speaking there goes on in it.
  func move(from: String, to: String) {
    for t in takes where t.place == from {
      if case .failed = t.phase { continue }
      change(t.id) { $0.place = to }
    }
  }

  /// Before a call opens the microphone: the recording is finished and the audio session free.
  func release() async {
    finish()
    await line?.value
  }

  // MARK: Writing down

  private func writeDown(_ id: UUID) {
    let url = file(id), write = write, stopped = line
    let hold = Hold()
    writing[id]?.cancel()
    writing[id] = Task {
      defer { hold.end() }
      await stopped?.value
      let r: Result<String, any Error>
      do { r = .success(try await write(url).trimmingCharacters(in: .whitespacesAndNewlines)) } catch { r = .failure(error) }
      guard !Task.isCancelled, let t = takes.first(where: { $0.id == id }), t.phase == .writing else { return }
      writing[id] = nil
      switch r {
      case .success("") where t.seconds > 10:
        change(id) { $0.phase = .failed("In der Aufnahme war nichts zu verstehen.") }
      case .success(""):
        remove(id)
        notice = (t.place, .text("Nichts verstanden."))
      case .success(let text):
        Spoken.note(text)
        change(id) { $0.phase = .written(text) }
      case .failure(let e):
        change(id) { $0.phase = .failed(e.localizedDescription) }
        if UIApplication.shared.applicationState != .active { later.insert(id) }
      }
    }
  }

  /// The file to mini1, its words back.
  nonisolated static func transcribe(_ url: URL) async throws -> String {
    struct R: Decodable { let text: String }
    // Out of reach is known in seconds, not after the long wait a five-minute recording may take.
    var ping = URLRequest(url: API.url("/api/voice/status"))
    ping.timeoutInterval = 8
    _ = try await API.raw(ping)
    var r = URLRequest(url: API.url("/api/voice/transcribe?type=audio%2Faac"))
    r.httpMethod = "POST"
    r.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
    r.timeoutInterval = 900
    return try JSONDecoder().decode(R.self, from: try await API.raw(r, file: url)).text
  }

  // MARK: Interruptions

  private func watch() {
    let c = NotificationCenter.default
    let on = { (n: Notification.Name, f: @escaping @MainActor (Notification) -> Void) in
      self.watching.append(c.addObserver(forName: n, object: nil, queue: .main) { x in
        nonisolated(unsafe) let x = x
        MainActor.assumeIsolated { f(x) }
      })
    }
    // A phone call, an alarm, Siri.
    on(AVAudioSession.interruptionNotification) { [weak self] n in
      if n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue { self?.finish() }
    }
    // The headphones Alex speaks into are gone.
    on(AVAudioSession.routeChangeNotification) { [weak self] n in
      if n.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue { self?.finish() }
    }
    on(AVAudioSession.mediaServicesWereResetNotification) { [weak self] _ in self?.finish() }
    // Another app in front or the screen locked.
    on(UIApplication.didEnterBackgroundNotification) { [weak self] _ in self?.finish() }
    on(UIApplication.didBecomeActiveNotification) { [weak self] _ in
      guard let self else { return }
      let ids = self.later
      self.later = []
      ids.forEach(self.retry)
    }
  }

  // MARK: The recordings on disk

  func file(_ id: UUID) -> URL { dir.appending(path: "\(id.uuidString).aac") }
  private func note(_ id: UUID) -> URL { dir.appending(path: "\(id.uuidString).json") }
  private func save(_ t: Take) { try? JSONEncoder().encode(t).write(to: note(t.id), options: .atomic) }
  private func erase(_ id: UUID) {
    try? FileManager.default.removeItem(at: file(id))
    try? FileManager.default.removeItem(at: note(id))
  }

  /// What an earlier run of the app left: written text still goes into its composer, the rest waits for "Erneut versuchen".
  private func load() {
    let notes = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil))?.filter { $0.pathExtension == "json" } ?? []
    for n in notes {
      guard let d = try? Data(contentsOf: n), var t = try? JSONDecoder().decode(Take.self, from: d) else { continue }
      let bytes = (try? file(t.id).resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
      if case .written = t.phase {} else {
        guard bytes > 0 else { erase(t.id); continue }
        if t.seconds == 0 { t.seconds = Double(bytes) / Double(PhoneMic.bitRate / 8) }
        if t.phase == .recording || t.phase == .writing { t.phase = .failed("Die App wurde unterbrochen. Deine Aufnahme ist noch da.") }
      }
      takes.append(t)
    }
    takes.sort { $0.at < $1.at }
  }

  // MARK: Small things

  private func phase(_ id: UUID) -> Take.Phase? { takes.first { $0.id == id }?.phase }
  private func place(_ id: UUID) -> String? { takes.first { $0.id == id }?.place }
  private func change(_ id: UUID, _ f: (inout Take) -> Void) {
    guard let i = takes.firstIndex(where: { $0.id == id }) else { return }
    var t = takes[i]
    f(&t)
    takes[i] = t
    save(t)
  }
  private func remove(_ id: UUID) { takes.removeAll { $0.id == id }; later.remove(id); erase(id) }
  private func rest() {
    meter?.cancel(); meter = nil
    began = nil
    UIApplication.shared.isIdleTimerDisabled = false
  }
  private func next(_ f: @escaping @MainActor () async -> Void) {
    let before = line
    line = Task { await before?.value; await f() }
  }
  private func measure() {
    meter = Task { [weak self, mic] in
      while !Task.isCancelled {
        let l = await mic.level()
        guard let self, !Task.isCancelled else { return }
        self.levels.append(l)
        if self.levels.count > 160 { self.levels.removeFirst(self.levels.count - 160) }
        try? await Task.sleep(for: .seconds(Self.levelStep))
      }
    }
  }

  #if DEBUG
  /// Tests and screenshots only: a take in a given state, no microphone.
  func show(_ t: Take, levels: [Double] = [], began: Date? = nil) { takes.append(t); self.levels = levels; self.began = began }
  func show(_ n: Notice, _ place: String) { notice = (place, n) }
  #endif
}

/// Keeps the app awake while a recording is finished and written down after Alex left the app.
@MainActor private final class Hold {
  private var id: UIBackgroundTaskIdentifier = .invalid
  init() { id = UIApplication.shared.beginBackgroundTask(withName: "diktat") { [weak self] in MainActor.assumeIsolated { self?.end() } } }
  func end() {
    guard id != .invalid else { return }
    UIApplication.shared.endBackgroundTask(id)
    id = .invalid
  }
}

/// The iPhone's (and iPad's) microphone into a file. All of it on one queue: opening the audio session blocks.
final class PhoneMic: DictationMic, @unchecked Sendable {
  static let bitRate = 32_000
  /// 16 kHz mono is what whisper hears anyway: about 240 KB a minute.
  static let settings: [String: any Sendable] = [
    AVFormatIDKey: Int(kAudioFormatMPEG4AAC), AVSampleRateKey: 16_000.0, AVNumberOfChannelsKey: 1,
    AVEncoderBitRateKey: bitRate, AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
  ]
  private let q = DispatchQueue(label: "dev.mosesgdev.jeff.diktat")
  private var rec: AVAudioRecorder?
  /// The session's look before (a video played in the app needs it back).
  private var before: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?

  func start(_ url: URL) async throws {
    try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, any Error>) in
      q.async { [self] in
        c.resume(with: Result {
          let s = AVAudioSession.sharedInstance()
          before = (s.category, s.mode, s.categoryOptions)
          try s.setCategory(.record, mode: .default, options: [.allowBluetoothHFP])
          try s.setActive(true)
          // The encoder refuses a fixed bit rate on some inputs: then its own.
          for s in [Self.settings, Self.settings.filter { $0.key != AVEncoderBitRateKey }] {
            let r = try AVAudioRecorder(url: url, settings: s)
            r.isMeteringEnabled = true
            if r.record() { rec = r; return }
          }
          throw APIError(message: "Das Mikrofon ist gerade belegt.")
        })
      }
    }
  }

  func level() async -> Double {
    await withCheckedContinuation { c in
      q.async { [self] in
        guard let rec else { return c.resume(returning: 0) }
        rec.updateMeters()
        // -50 dB (a quiet room) … -8 dB (speaking close to the phone).
        c.resume(returning: min(1, max(0, (Double(rec.averagePower(forChannel: 0)) + 50) / 42)))
      }
    }
  }

  func stop() async {
    await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
      q.async { [self] in
        rec?.stop(); rec = nil
        if let b = before {
          before = nil
          let s = AVAudioSession.sharedInstance()
          try? s.setActive(false, options: .notifyOthersOnDeactivation)
          try? s.setCategory(b.0, mode: b.1, options: b.2)
        }
        c.resume()
      }
    }
  }
}

/// The spoken words into what is already in the field.
enum DictationText {
  /// `at`: UTF-16 offset of the cursor, nil or out of range = the end. Gives the new text and the cursor after the words.
  static func insert(_ spoken: String, into text: String, at: Int?) -> (text: String, cursor: Int) {
    let s = spoken.trimmingCharacters(in: .whitespacesAndNewlines)
    let u = text.utf16
    var i = text.endIndex
    if let at, at >= 0, at < u.count {
      // Never inside an emoji.
      let raw = u.index(u.startIndex, offsetBy: at)
      i = text.indices.last { $0 <= raw } ?? text.endIndex
    }
    guard !s.isEmpty else { return (text, text[..<i].utf16.count) }
    let head = text[..<i], tail = text[i...]
    let open: Set<Character> = ["(", "[", "{", "„", "»", "/", "@", "#"]
    let shut: Set<Character> = [".", ",", ";", ":", "!", "?", ")", "]", "}", "“", "”", "«", "…"]
    let a = head.last.map { $0.isWhitespace || open.contains($0) } ?? true ? "" : " "
    let z = tail.first.map { $0.isWhitespace || shut.contains($0) } ?? true ? "" : " "
    let front = head + a + s
    return (front + z + tail, front.utf16.count)
  }
}

/// Spoken messages, as on the web (web/src/lib/voice.ts): what dictation wrote is remembered for 15 minutes, and a
/// message that is mostly that text goes out with `voice: true` (the server counts them, "Gespräch mit Jeff").
@MainActor enum Spoken {
  private static var heard: [(text: String, at: Date)] = []
  static func note(_ text: String, now: Date = .now) {
    heard = heard.filter { now.timeIntervalSince($0.at) < 900 }.suffix(30) + [(norm(text), now)]
  }
  static func most(of text: String, now: Date = .now) -> Bool {
    let t = norm(text)
    guard !t.isEmpty else { return false }
    let covered = heard.filter { now.timeIntervalSince($0.at) < 900 && !$0.text.isEmpty && t.contains($0.text) }.reduce(0) { $0 + $1.text.count }
    return covered * 2 >= t.count
  }
  private static func norm(_ s: String) -> String { s.split(whereSeparator: \.isWhitespace).joined(separator: " ").lowercased() }
  static func reset() { heard = [] }
}
