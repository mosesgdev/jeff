// The Mac's screen on this device: connecting, coming back after a dropped network, input. The parts for modifiers, clicks
// and scrolling follow PinchDesk (MIT, © 2026 PinchDesk contributors). See ios/THIRD_PARTY_NOTICES.md.
import CoreGraphics
import Observation
import UIKit

@MainActor @Observable
final class RemoteSession {
  enum Phase: Equatable { case idle, connecting, signingIn, connected, again, failed(RemoteFault) }

  private(set) var phase: Phase = .idle
  private(set) var hasPicture = false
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

  var size: CGSize { picture?.size ?? .zero }
  /// The Mac's screen is there, or comes back.
  var open: Bool { was && [.connected, .again, .connecting, .signingIn].contains(phase) }
  var busy: Bool { [.connecting, .signingIn, .again].contains(phase) }

  // MARK: Connection

  func connect(host: String, port: UInt16 = 5900, login: MacLogin, signedIn: (() -> Void)? = nil) {
    close()
    self.host = host; self.port = port; self.login = login; onSignedIn = signedIn
    phase = .connecting
    UIApplication.shared.isIdleTimerDisabled = true
    dial()
  }

  func disconnect() { close(); phase = .idle }

  /// Everything goes, the login first.
  private func close() {
    login = nil; onSignedIn = nil
    hangUp()
    work?.cancel(); work = nil
    was = false; tries = 0; left = nil
    picture = nil; cursor = nil; hasPicture = false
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
    let c = RFBClient(address: address, port: port,
      onEvent: { [weak self] e in if let self, mine.is(self.client) { self.handle(e) } },
      onPicture: { [weak self] p in
        guard let self, mine.is(self.client) else { return }
        self.picture = p
        if !self.hasPicture { self.hasPicture = true }
        self.onPicture?()
      },
      onCursor: { [weak self] c in if let self, mine.is(self.client) { self.cursor = c; self.onCursor?() } })
    mine.client = c
    client = c
    c.start(login)
  }
  @MainActor private final class Mark { weak var client: RFBClient?; func `is`(_ c: RFBClient?) -> Bool { c != nil && c === client } }

  private func handle(_ e: RFBClient.Event) {
    switch e {
    case .signingIn: if !was { phase = .signingIn }
    case .connected:
      was = true; tries = 0; phase = .connected
      onSignedIn?(); onSignedIn = nil
    case .failed(let f): failed(f)
    }
  }

  private func failed(_ f: RemoteFault) {
    hangUp()
    // Only a dropped network is worth another try by itself; never a login, or the Mac locks it.
    guard was, f.retry || f == .sharingOff, tries < Self.attempts else {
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
    (UInt16(min(max(p.x, 0), max(size.width - 1, 0))), UInt16(min(max(p.y, 0), max(size.height - 1, 0))))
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
  func press(_ buttons: UInt8, at p: CGPoint) {
    for m in modifiers.active { client?.sendKey(m.keysym, down: true) }
    move(to: p, buttons: buttons)
  }
  func release(at p: CGPoint) {
    move(to: p)
    for m in modifiers.active.reversed() { client?.sendKey(m.keysym, down: false) }
    modifiers.consume()
  }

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

  func tap(_ m: RemoteModifier) { modifiers.tap(m) }
  func refresh() { client?.refresh() }

  private func withModifiers(_ act: () -> Void) { hold(modifiers.active, act); modifiers.consume() }
  private func hold(_ held: [RemoteModifier], _ act: () -> Void) {
    for m in held { client?.sendKey(m.keysym, down: true) }
    act()
    for m in held.reversed() { client?.sendKey(m.keysym, down: false) }
  }

  #if DEBUG
  /// Pictures of the screens without a Mac.
  func demo(_ p: Phase, _ picture: RFBClient.Picture?) {
    self.picture = picture; hasPicture = picture != nil; was = picture != nil; phase = p; onPicture?()
  }
  #endif
}
