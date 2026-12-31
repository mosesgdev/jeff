// The Mac's screen on this device: connecting, coming back after a dropped network, input. The parts for modifiers, clicks
// and scrolling follow PinchDesk (MIT, © 2026 PinchDesk contributors). See ios/THIRD_PARTY_NOTICES.md.
import CoreGraphics
import Foundation
import Observation
import UIKit

@MainActor @Observable
final class RemoteSession {
  enum Phase: Equatable { case idle, connecting, signingIn, connected, again, failed(RemoteFault) }

  private(set) var phase: Phase = .idle
  private(set) var hasPicture = false
  /// The Mac was there but Screen Sharing not ready: it is tried again by itself.
  private(set) var waits = false
  @ObservationIgnored var greeting = RFBClient.greeting
  private(set) var modifiers = StickyModifiers()
  /// Another app is in front, or the app switcher: the Mac's picture is covered.
  private(set) var covered = false
  private(set) var host = ""
  /// The login was to be kept, but this device has no Face ID, Touch ID or code.
  var keepFailed = false

  // Pictures go straight to the canvas: observing them would rebuild every control with each one.
  @ObservationIgnored private(set) var picture: RFBClient.Picture?
  @ObservationIgnored private(set) var cursor: RemoteCursor?
  @ObservationIgnored var onPicture: (() -> Void)?
  @ObservationIgnored var onCursor: (() -> Void)?
  @ObservationIgnored var onCover: ((Bool) -> Void)?
  /// Called once when the Mac took this login: only now it is worth keeping.
  @ObservationIgnored private var onSignedIn: (() -> Void)?

  /// Which way the picture on the glass comes: the Mac's own Screen Sharing, or the stream from "Jeff Bildschirm" (screen/).
  enum Way { case sharing, stream }
  private(set) var way = Way.sharing
  /// What there is to say about the stream, in a line under the bar.
  enum News: Equatable { case searching, code(String), confirmed(String), paired, note(String) }
  private(set) var news: News?
  /// Paired with this Mac, and he wants the stream where it works.
  var paired: Bool { pin != nil }
  private(set) var wantsStream = UserDefaults.standard.object(forKey: "macScreenStream") as? Bool ?? true
  private(set) var streams: [StreamScreen] = []
  private var pin: StreamPin?
  @ObservationIgnored private var stream: StreamClient?
  @ObservationIgnored private var streamed: UInt32?
  @ObservationIgnored private var streamWork: Task<Void, Never>?
  @ObservationIgnored private var streamWait: TimeInterval = 10
  @ObservationIgnored private var streamSince: Date?
  @ObservationIgnored var streamPort = StreamWire.port
  /// Where the pairing goes (another place only in tests: the simulator has no face).
  @ObservationIgnored var canKeep: () -> Bool = { FaceVault.works }
  @ObservationIgnored var keepPin: (StreamPin, String) throws -> Void = StreamPinStore.save
  /// How long the stream gets before Screen Sharing is dialled as well.
  @ObservationIgnored var headStart: TimeInterval = 4
  /// Which part of `area` the picture shows; nil for all of it.
  @ObservationIgnored private(set) var spot: CGRect?
  private var wire: RemoteWire? { way == .stream ? stream : client }

  @ObservationIgnored private var client: RFBClient?
  @ObservationIgnored private var login: MacLogin?
  @ObservationIgnored private var port: UInt16 = 5900
  @ObservationIgnored private var tries = 0
  // Observed: `open` asks it first, and without that the screen would never hear that the login worked.
  private var was = false
  @ObservationIgnored private var work: Task<Void, Never>?
  @ObservationIgnored private var left: Date?
  static let attempts = 6
  /// How long the login is kept in memory while the app is in the background.
  static let away: TimeInterval = 5 * 60

  /// The part of the Mac's picture that is shown: everything, or one of its screens.
  @ObservationIgnored private(set) var area: CGRect = .zero
  var size: CGSize { area.size }
  /// The Mac's screens, when they can be told apart (Core/DisplaySplit.swift).
  private(set) var screens: [DisplaySplit.Screen] = []
  private(set) var chosen: DisplaySplit.Screen?
  /// Fewer colours and a smaller picture for a slow way (a Tailscale relay): by itself, or as he set it. Kept on this device.
  private(set) var saving = UserDefaults.standard.string(forKey: "macScreenSaving").flatMap(RemoteSaving.init) ?? .auto
  /// The gauge's numbers, once a second and only while it is shown.
  private(set) var reading: RemoteReading?
  var gauges = false { didSet { if !gauges { reading = nil } } }
  /// This Mac did not take the message for a smaller picture: not again until the next sign-in.
  @ObservationIgnored private var scales = true
  @ObservationIgnored private var seen: CGRect?
  @ObservationIgnored private var need: CGFloat?
  @ObservationIgnored private var typing: Task<Void, Never>?
  /// The Mac's screen is there, or comes back.
  var open: Bool { was && [.connected, .again, .connecting, .signingIn].contains(phase) }
  var busy: Bool { [.connecting, .signingIn, .again].contains(phase) }

  // MARK: Connection

  /// With a pairing the stream comes first, and Screen Sharing when it does not. One of the two has to be there.
  func connect(host: String, port: UInt16 = 5900, login: MacLogin?, pin: StreamPin? = nil, signedIn: (() -> Void)? = nil) {
    close()
    scales = true
    self.host = host; self.port = port; self.login = login; self.pin = pin; onSignedIn = signedIn
    phase = .connecting
    UIApplication.shared.isIdleTimerDisabled = true
    begin()
  }

  func disconnect() { close(); phase = .idle }

  private func begin() {
    let first = pin != nil && (wantsStream || login == nil)
    if first { openStream() }
    if login != nil { dial(after: first ? headStart : 0) }
  }

  /// Everything goes, the login first.
  private func close() {
    login = nil; pin = nil; onSignedIn = nil; waits = false
    hangUp(); closeStream()
    way = .sharing; news = nil; streamWait = 10
    work?.cancel(); work = nil
    was = false; tries = 0; left = nil
    typing?.cancel(); typing = nil
    picture = nil; spot = nil; cursor = nil; hasPicture = false; area = .zero; screens = []; chosen = nil
    seen = nil; need = nil; reading = nil
    modifiers = StickyModifiers()
    onPicture?()
    UIApplication.shared.isIdleTimerDisabled = false
  }

  private func hangUp() { client?.stop(); client = nil }
  private func closeStream() { streamWork?.cancel(); streamWork = nil; stream?.stop(); stream = nil; streams = []; streamed = nil }

  private func dial(after delay: TimeInterval = 0) {
    hangUp()
    work?.cancel()
    let host = host, port = port
    work = Task { [weak self] in
      if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
      guard !Task.isCancelled else { return }
      let route = await Tailnet.route(to: host, port: port)
      guard !Task.isCancelled, let self, let login = self.login else { return }
      switch route {
      case .off: self.failed(.tailscaleOff)
      case .outside: self.failed(.outside)
      case .unknown: self.failed(.unknownHost)
      case .ok(let address): self.begin(address, login)
      }
    }
  }

  private func begin(_ address: String, _ login: MacLogin) {
    // A client that was replaced may still have something on its way.
    let mine = Mark()
    let c = RFBClient(address: address, port: port, saving: saving, scales: scales, area: chosen?.area, seen: seen, need: need, glass: Self.glass, greeting: greeting,
      onEvent: { [weak self] e in if let self, mine.is(self.client) { self.handle(e) } },
      onPicture: { [weak self] p in
        guard let self, mine.is(self.client) else { return }
        self.show(p)
        if !self.hasPicture { self.hasPicture = true }
        self.onPicture?()
      },
      onCursor: { [weak self] c in if let self, mine.is(self.client) { self.cursor = c; self.onCursor?() } },
      onScreens: { [weak self] s in if let self, mine.is(self.client), self.chosen == nil { self.screens = s } },
      onReading: { [weak self] r in if let self, mine.is(self.client), self.gauges { self.reading = r } })
    mine.client = c
    client = c
    c.start(login)
  }
  @MainActor private final class Mark { weak var client: RFBClient?; func `is`(_ c: RFBClient?) -> Bool { c != nil && c === client } }

  private func show(_ p: RFBClient.Picture) {
    let whole = CGRect(origin: .zero, size: p.size)
    // A screen was plugged in or out: the one he chose may be gone.
    if chosen != nil, abs(whole.width - screensOf.width) > 3 || abs(whole.height - screensOf.height) > 3 { chosen = nil; screens = []; client?.show(nil) }
    screensOf = whole
    let k = CGFloat(p.image.width) / max(p.size.width, 1)
    if let c = chosen, let part = p.image.cropping(to: CGRect(x: c.area.minX * k, y: c.area.minY * k, width: c.area.width * k, height: c.area.height * k).integral) {
      picture = RFBClient.Picture(image: part, size: c.area.size); area = c.area
    } else { picture = p; area = whole }
  }
  @ObservationIgnored private var screensOf: CGRect = .zero

  /// One screen or, with nil, all of them. Only that part is asked for from now on.
  func choose(_ s: DisplaySplit.Screen?) {
    if way == .stream { return }
    guard chosen != s else { return }
    chosen = s; seen = nil; need = nil
    client?.show(s?.area)
    #if DEBUG
    if client == nil, let demoWhole { show(demoWhole); onPicture?() }
    #endif
  }

  func save(_ s: RemoteSaving) {
    guard saving != s else { return }
    saving = s; UserDefaults.standard.set(s.rawValue, forKey: "macScreenSaving")
    client?.save(s)
  }

  /// The view shows this part of `size`, with so many pixels of the glass for one of the Mac's. Only that is asked for.
  func look(at part: CGRect, need n: CGFloat) {
    let there = part.offsetBy(dx: area.minX, dy: area.minY)
    guard area.width > 0, there != seen || n != need else { return }
    seen = there; need = n
    if way == .stream {
      if let s = streamed { stream?.look(screen: s, part: there, glass: CGSize(width: there.width * n, height: there.height * n)) }
      return
    }
    client?.look(at: there, need: n)
  }
  /// This device's screen in its own pixels, until the view has been laid out.
  private static var glass: CGSize {
    guard let s = UIApplication.shared.connectedScenes.lazy.compactMap({ $0 as? UIWindowScene }).first else { return .zero }
    let b = s.coordinateSpace.bounds.size, k = s.traitCollection.displayScale
    return CGSize(width: b.width * k, height: b.height * k)
  }

  private func handle(_ e: RFBClient.Event) {
    switch e {
    case .signingIn: waits = false; if !was { phase = .signingIn }
    case .connected:
      guard way == .sharing else { return hangUp() }
      was = true; tries = 0; phase = .connected
      onSignedIn?(); onSignedIn = nil
    case .failed(let f): failed(f)
    }
  }

  private func failed(_ f: RemoteFault) {
    // It hung up, or sent nonsense, over the smaller picture: once more without. The sign-in was right a moment ago.
    let tooNew = was && scales && client.map { $0.scalingInDoubt || f == .broken && $0.usesNew } == true
    if tooNew { scales = false }
    hangUp()
    // Nothing of the login was sent yet, so trying again cannot lock it.
    if !was, f == .notReady, tries < 2 {
      tries += 1; waits = true
      if left == nil { dial(after: 1) }
      return
    }
    // Only a dropped network is worth another try by itself; never a login, or the Mac locks it.
    guard was, tooNew || f.retry || f == .sharingOff, tries < Self.attempts else {
      close(); phase = .failed(f)
      return
    }
    phase = .again
    guard left == nil else { return } // `back` goes on
    let wait = min(0.5 * pow(2, Double(tries)), 8)
    tries += 1
    dial(after: wait)
  }

  // MARK: Leaving the app

  func cover(_ on: Bool) { covered = on; onCover?(on) }

  /// In the background: no connection, no picture in memory.
  func leave() {
    cover(true)
    guard phase != .idle, login != nil || pin != nil, left == nil else { return }
    left = .now
    work?.cancel(); work = nil
    hangUp(); closeStream()
    if news != nil, news != .paired { news = nil }
    way = .sharing
    typing?.cancel(); typing = nil
    picture = nil; spot = nil; hasPicture = false; onPicture?()
    modifiers = StickyModifiers()
    phase = was ? .again : .connecting
  }

  func back(now: Date = .now) {
    cover(false)
    guard let l = left else { return }
    left = nil
    if now.timeIntervalSince(l) > Self.away { disconnect() } else { tries = 0; begin() }
  }

  // MARK: The stream (Remote/Stream, screen/)

  /// "Schneller Stream" on or off. Off, everything is as it was before there was one.
  func stream(_ on: Bool) {
    guard on != wantsStream else { return }
    wantsStream = on; UserDefaults.standard.set(on, forKey: "macScreenStream")
    news = nil; streamWait = 10
    if on { openStream() } else if way == .stream, login == nil {
      failed(stream: .streamStopped)
    } else { closeStream(); if way == .stream { backToSharing(nil) } }
  }

  /// Takes one of the streamed screens.
  func choose(stream s: StreamScreen) {
    guard way == .stream, s.id != streamed else { return }
    ask(for: s)
  }
  var streamedScreen: UInt32? { way == .stream ? streamed : nil }

  private func ask(for s: StreamScreen) {
    streamed = s.id; seen = nil; need = nil
    stream?.look(screen: s.id, part: CGRect(x: 0, y: 0, width: s.width, height: s.height), glass: Self.glass)
  }

  private func openStream(after delay: TimeInterval = 0) {
    closeStream()
    guard let pin, wantsStream || login == nil else { return }
    connectStream(key: pin.key, mac: pin.mac, after: delay)
  }

  private func connectStream(key: NoiseXX.Private, mac: Data?, after delay: TimeInterval) {
    let host = host, port = streamPort
    streamWork = Task { [weak self] in
      if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
      guard !Task.isCancelled else { return }
      let route = await Tailnet.route(to: host, port: port)
      guard !Task.isCancelled, let self else { return }
      guard case .ok(let address) = route else {
        if mac == nil { self.news = .note(RemoteFault.tailscaleOff.title) } else { self.streamEnded(.lost) }
        return
      }
      let mine = StreamMark()
      let c = StreamClient(address: address, port: port, key: key, mac: mac,
        onEvent: { [weak self] e in if let self, mine.is(self.stream) { mac == nil ? self.pairing(e, key) : self.handle(e) } },
        onPicture: { [weak self] p in if let self, mine.is(self.stream) { self.show(p) } },
        onCursor: { [weak self] c in if let self, mine.is(self.stream) { self.streamCursor = c; if self.way == .stream { self.cursor = c; self.onCursor?() } } },
        onReading: { [weak self] r in if let self, mine.is(self.stream), self.gauges, self.way == .stream { self.reading = r } })
      mine.client = c
      self.stream = c
      c.start()
    }
  }
  @ObservationIgnored private var streamCursor: RemoteCursor?
  @MainActor private final class StreamMark { weak var client: StreamClient?; func `is`(_ c: StreamClient?) -> Bool { c != nil && c === client } }

  private func handle(_ e: StreamClient.Event) {
    switch e {
    case .state(.ready, let list):
      streams = list
      guard let s = list.first(where: { $0.id == streamed }) ?? list.first(where: { s in chosen.map { abs($0.area.width - CGFloat(s.width)) < 3 && abs($0.area.height - CGFloat(s.height)) < 3 } ?? false })
        ?? list.first(where: \.isMain) ?? list.first else { return streamEnded(.lost) }
      ask(for: s)
    case .state(.locked, _): without(.streamLocked, "Das MacBook ist gesperrt. Du siehst es über die Bildschirmfreigabe.")
    case .state(.notAllowed, _): without(.streamNotAllowed, "Am MacBook fehlt noch eine Freigabe. Schau in Jeff Bildschirm nach.")
    case .state(.unknownDevice, _):
      // Taken off the list on the Mac: this key is worth nothing any more.
      StreamPinStore.delete(host); pin = nil; closeStream()
      without(.streamUnpaired, "Das MacBook kennt dieses \(Device.kind) nicht mehr. Kopple es unter „…“ neu.")
    case .state(.replaced, _): failed(stream: .streamTaken)
    case .state(.stopped, _): failed(stream: .streamStopped)
    case .state(.pairing, _), .code, .paired: break
    case .ended(let end): streamEnded(end)
    }
  }

  /// He ended it at the Mac, or took it to another device: then nothing is dialled by itself, on either way.
  private func failed(stream f: RemoteFault) { close(); phase = .failed(f) }

  /// The stream is there but shows nothing (yet). It stays connected, and takes over again when it can.
  private func without(_ f: RemoteFault, _ words: String) {
    guard login != nil else { return failed(stream: f) }
    news = .note(words)
    if way == .stream { backToSharing(words) } else if client == nil { dial() }
  }

  /// Screen Sharing again, with the login that is still in memory.
  private func backToSharing(_ words: String?) {
    way = .sharing; reading = nil
    typing?.cancel(); typing = nil; modifiers = StickyModifiers(); pressed = []
    if let words { news = .note(words) }
    tries = 0; seen = nil; need = nil; chosen = nil; screens = []
    phase = .again
    dial()
  }

  private func streamEnded(_ e: StreamClient.End) {
    let long = streamSince.map { Date.now.timeIntervalSince($0) > 60 } ?? false
    streamSince = nil
    closeStream()
    if e == .otherMac {
      pin = nil
      return without(.streamOtherMac, "Jeff Bildschirm antwortet mit einem anderen Schlüssel als beim Koppeln. Kopple neu, falls du es neu eingerichtet hast.")
    }
    guard login != nil else {
      guard was, e != .notRunning, tries < Self.attempts else { return failed(stream: e == .notRunning ? .streamOff : .streamLost) }
      way = .sharing; phase = .again; tries += 1
      return openStream(after: min(TimeInterval(1 << (tries - 1)), 10))
    }
    if way == .stream { backToSharing(e == .stalled ? "Der Stream klemmt. Du siehst das MacBook über die Bildschirmfreigabe." : "Der Stream ist weg. Du siehst das MacBook über die Bildschirmfreigabe.") } else if client == nil, phase != .connected { dial() }
    // Not back and forth on a bad way: each time later, unless it had worked for a while.
    streamWait = long ? 10 : min(streamWait * 2, 120)
    openStream(after: streamWait)
  }

  private func show(_ p: StreamClient.Picture) {
    guard let s = streams.first(where: { $0.id == p.screen }), p.screen == streamed else { return }
    if way != .stream {
      // Only with a picture in hand: until then the other way stays on the glass.
      way = .stream; streamSince = .now
      hangUp(); work?.cancel(); work = nil
      typing?.cancel(); typing = nil; modifiers = StickyModifiers(); pressed = []
      waits = false; reading = nil; chosen = nil; screens = []
      if case .note = news { news = nil }
      cursor = streamCursor; onCursor?()
      was = true; tries = 0; phase = .connected
    }
    let whole = CGRect(x: 0, y: 0, width: s.width, height: s.height)
    if area != whole { area = whole; seen = nil; need = nil }
    picture = RFBClient.Picture(image: p.image, size: p.part.size)
    spot = p.part == whole ? nil : p.part
    if !hasPicture { hasPicture = true }
    onPicture?()
  }

  // MARK: Pairing

  /// While he sees the Mac over Screen Sharing: there he confirms the digits, here too.
  func pair() {
    guard phase == .connected, way == .sharing else { return }
    guard canKeep() else { news = .note("Dafür braucht dieses \(Device.kind) einen Code und Face ID oder Touch ID."); return }
    closeStream()
    news = .searching
    connectStream(key: NoiseXX.Private(), mac: nil, after: 0)
  }
  func confirmPair() {
    guard case .code(let c) = news else { return }
    news = .confirmed(c)
    stream?.confirm(name: UIDevice.current.name)
  }
  func dismissNews() {
    if news == .searching || { if case .code = news { true } else if case .confirmed = news { true } else { false } }() { closeStream(); if pin != nil { openStream(after: streamWait) } }
    news = nil
  }
  /// The next connection asks for the Mac's name and password again; the Mac's own list is cleared there.
  func unpair() {
    StreamPinStore.delete(host); pin = nil
    if way == .stream, login == nil { return disconnect() }
    closeStream(); news = nil
    if way == .stream { backToSharing(nil) }
  }

  private func pairing(_ e: StreamClient.Event, _ key: NoiseXX.Private) {
    switch e {
    case .code(let c): news = .code(c)
    case .paired(let mac):
      let p = StreamPin(key: key, mac: mac)
      do { try keepPin(p, host) } catch {
        closeStream(); news = .note("Der Schlüssel ließ sich nicht sichern. Prüf Face ID oder Touch ID und kopple neu."); return
      }
      pin = p; news = .paired; streamWait = 10
      wantsStream = true; UserDefaults.standard.set(true, forKey: "macScreenStream")
      openStream(after: 0.3)
    case .state(.pairing, _): break
    case .state:
      let asked = news == .searching
      closeStream()
      news = .note(asked ? "Am MacBook wartet noch niemand. Klick dort in Jeff Bildschirm auf „Koppeln“ und versuch es noch einmal." : "Nicht gekoppelt. Am MacBook wurde abgebrochen.")
    case .ended(let end):
      closeStream()
      news = .note(end == .notRunning ? "Jeff Bildschirm läuft am MacBook nicht. Starte es dort und versuch es noch einmal." : "Die Kopplung kam nicht zustande. Versuch es noch einmal.")
    }
  }

  // MARK: Input

  private func place(_ p: CGPoint) -> (UInt16, UInt16) {
    (UInt16(area.minX + min(max(p.x, 0), max(size.width - 1, 0))), UInt16(area.minY + min(max(p.y, 0), max(size.height - 1, 0))))
  }

  func move(to p: CGPoint, buttons: UInt8 = 0) {
    let (x, y) = place(p)
    wire?.sendPointer(x: x, y: y, buttons: buttons)
  }

  /// 1 left, 2 middle, 4 right.
  func click(at p: CGPoint, button: UInt8) {
    withModifiers { move(to: p); move(to: p, buttons: button); move(to: p) }
  }

  /// A drag's button goes down with the modifiers that are on, and they are let go with it.
  func press(_ buttons: UInt8, at p: CGPoint, with held: [RemoteModifier] = []) {
    pressed = RemoteModifier.allCases.filter { held.contains($0) || modifiers[$0] != .off }
    for m in pressed { wire?.sendKey(m.keysym, down: true) }
    move(to: p, buttons: buttons)
  }
  func release(at p: CGPoint) {
    move(to: p)
    for m in pressed.reversed() { wire?.sendKey(m.keysym, down: false) }
    pressed = []
    modifiers.consume()
  }
  @ObservationIgnored private var pressed: [RemoteModifier] = []

  func scroll(_ s: RemoteScroll, at p: CGPoint) {
    let (x, y) = place(p)
    wire?.sendScroll(s, x: x, y: y)
  }

  func type(_ text: String) {
    for c in text.unicodeScalars {
      switch c {
      case "\n", "\r": key(RemoteKey.returnKey)
      case "\t": key(RemoteKey.tab)
      default: key(RemoteKey.character(c))
      }
    }
  }

  func key(_ keysym: UInt32, with held: [RemoteModifier] = []) {
    let all = RemoteModifier.allCases.filter { held.contains($0) || modifiers[$0] != .off }
    hold(all) { wire?.sendKey(keysym, down: true); wire?.sendKey(keysym, down: false) }
    modifiers.consume()
  }

  /// Text from this device, typed: the Mac takes no clipboard from others than Apple. A line break is Shift-Return, so a
  /// chat does not send half of it. Slowly enough that the Mac loses none.
  static let most = 10_000
  func paste(_ text: String) {
    let clean = text.replacingOccurrences(of: "\r\n", with: "\n").precomposedStringWithCanonicalMapping.prefix(Self.most)
    typing?.cancel()
    typing = Task { [weak self] in
      for (i, c) in clean.unicodeScalars.enumerated() {
        guard !Task.isCancelled, let self, self.phase == .connected else { return }
        switch c {
        case "\n": self.key(RemoteKey.returnKey, with: [.shift])
        case "\t": self.key(RemoteKey.tab)
        default: if c.value >= 32 { self.key(RemoteKey.character(c)) }
        }
        if i % 8 == 7 { try? await Task.sleep(for: .milliseconds(16)) }
      }
    }
  }

  /// At the Mac's lock screen: his password into its field, then Return. Only on his tap (it types where the cursor is).
  func unlock() {
    guard let login, phase == .connected, way == .sharing else { return }
    typing?.cancel()
    modifiers = StickyModifiers()
    typing = Task { [weak self] in
      // The first key wakes the screen and brings the field; it types nothing.
      self?.key(RemoteKey.escape)
      try? await Task.sleep(for: .seconds(1.2))
      guard !Task.isCancelled, let self, self.phase == .connected, self.login == login else { return }
      for c in login.password.precomposedStringWithCanonicalMapping.unicodeScalars { self.key(RemoteKey.character(c)) }
      self.key(RemoteKey.returnKey)
    }
  }

  func tap(_ m: RemoteModifier) { modifiers.tap(m) }
  func refresh() { wire?.refresh() }

  private func withModifiers(_ act: () -> Void) { hold(modifiers.active, act); modifiers.consume() }
  private func hold(_ held: [RemoteModifier], _ act: () -> Void) {
    for m in held { wire?.sendKey(m.keysym, down: true) }
    act()
    for m in held.reversed() { wire?.sendKey(m.keysym, down: false) }
  }

  #if DEBUG
  @ObservationIgnored private var demoWhole: RFBClient.Picture?
  /// Pictures of the screens without a Mac.
  func demo(_ p: Phase, _ picture: RFBClient.Picture?, screens: [DisplaySplit.Screen] = [], reading: RemoteReading? = nil, news: News? = nil, way: Way = .sharing) {
    self.news = news; self.way = way
    self.reading = reading
    self.screens = screens; screensOf = CGRect(origin: .zero, size: picture?.size ?? .zero)
    demoWhole = picture; self.picture = picture; area = CGRect(origin: .zero, size: picture?.size ?? .zero); hasPicture = picture != nil; was = picture != nil; phase = p; onPicture?()
  }
  #endif
}
