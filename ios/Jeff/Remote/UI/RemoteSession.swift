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

  func connect(host: String, port: UInt16 = 5900, login: MacLogin, signedIn: (() -> Void)? = nil) {
    close()
    scales = true
    self.host = host; self.port = port; self.login = login; onSignedIn = signedIn
    phase = .connecting
    UIApplication.shared.isIdleTimerDisabled = true
    dial()
  }

  func disconnect() { close(); phase = .idle }

  /// Everything goes, the login first.
  private func close() {
    login = nil; onSignedIn = nil; waits = false
    hangUp()
    work?.cancel(); work = nil
    was = false; tries = 0; left = nil
    typing?.cancel(); typing = nil
    picture = nil; cursor = nil; hasPicture = false; area = .zero; screens = []; chosen = nil
    seen = nil; need = nil; reading = nil
    modifiers = StickyModifiers()
    onPicture?()
    UIApplication.shared.isIdleTimerDisabled = false
  }

  private func hangUp() { client?.stop(); client = nil }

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
    guard phase != .idle, login != nil, left == nil else { return }
    left = .now
    work?.cancel(); work = nil
    hangUp()
    typing?.cancel(); typing = nil
    picture = nil; hasPicture = false; onPicture?()
    modifiers = StickyModifiers()
    phase = was ? .again : .connecting
  }

  func back(now: Date = .now) {
    cover(false)
    guard let l = left else { return }
    left = nil
    if now.timeIntervalSince(l) > Self.away { disconnect() } else { tries = 0; dial() }
  }

  // MARK: Input

  private func wire(_ p: CGPoint) -> (UInt16, UInt16) {
    (UInt16(area.minX + min(max(p.x, 0), max(size.width - 1, 0))), UInt16(area.minY + min(max(p.y, 0), max(size.height - 1, 0))))
  }

  func move(to p: CGPoint, buttons: UInt8 = 0) {
    let (x, y) = wire(p)
    client?.sendPointer(x: x, y: y, buttons: buttons)
  }

  /// 1 left, 2 middle, 4 right.
  func click(at p: CGPoint, button: UInt8) {
    withModifiers { move(to: p); move(to: p, buttons: button); move(to: p) }
  }

  /// A drag's button goes down with the modifiers that are on, and they are let go with it.
  func press(_ buttons: UInt8, at p: CGPoint, with held: [RemoteModifier] = []) {
    pressed = RemoteModifier.allCases.filter { held.contains($0) || modifiers[$0] != .off }
    for m in pressed { client?.sendKey(m.keysym, down: true) }
    move(to: p, buttons: buttons)
  }
  func release(at p: CGPoint) {
    move(to: p)
    for m in pressed.reversed() { client?.sendKey(m.keysym, down: false) }
    pressed = []
    modifiers.consume()
  }
  @ObservationIgnored private var pressed: [RemoteModifier] = []

  func scroll(_ s: RemoteScroll, at p: CGPoint) {
    let (x, y) = wire(p)
    client?.sendScroll(s, x: x, y: y)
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
    hold(all) { client?.sendKey(keysym, down: true); client?.sendKey(keysym, down: false) }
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
    guard let login, phase == .connected else { return }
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
  func refresh() { client?.refresh() }

  private func withModifiers(_ act: () -> Void) { hold(modifiers.active, act); modifiers.consume() }
  private func hold(_ held: [RemoteModifier], _ act: () -> Void) {
    for m in held { client?.sendKey(m.keysym, down: true) }
    act()
    for m in held.reversed() { client?.sendKey(m.keysym, down: false) }
  }

  #if DEBUG
  @ObservationIgnored private var demoWhole: RFBClient.Picture?
  /// Pictures of the screens without a Mac.
  func demo(_ p: Phase, _ picture: RFBClient.Picture?, screens: [DisplaySplit.Screen] = [], reading: RemoteReading? = nil) {
    self.reading = reading
    self.screens = screens; screensOf = CGRect(origin: .zero, size: picture?.size ?? .zero)
    demoWhole = picture; self.picture = picture; area = CGRect(origin: .zero, size: picture?.size ?? .zero); hasPicture = picture != nil; was = picture != nil; phase = p; onPicture?()
  }
  #endif
}
