// "MacBook": the Mac's own screen on the iPad and iPhone, over its built-in Screen Sharing and Tailscale (DESIGN.md §12
// "MacBook-Bildschirm"). First the sign-in, then the picture with a bar beside it that never lies on the Mac's menu bar.
import GameController
import SwiftUI

struct RemoteScreen: View {
  @Environment(\.dismiss) private var dismiss
  @State private var session: RemoteSession
  @Environment(\.colorScheme) private var scheme
  /// The app's own look. Going back to "no wish" would leave the sign-in dark after the desk, so it is named.
  @State private var own: ColorScheme?
  init(session: RemoteSession? = nil) { _session = State(initialValue: session ?? RemoteSession()) }
  var body: some View {
    Group { if session.open { RemoteDesk(session: session) } else { RemoteSignIn(session: session) { dismiss() } } }
      .preferredColorScheme(session.open ? .dark : own)
      .onAppear {
        RemoteTurn.set(true)
        if !session.open { own = scheme }
        #if DEBUG
        if RemoteSession.demoWanted { session.demoDesk() }
        #endif
      }
      .onDisappear { session.disconnect(); RemoteTurn.set(false) }
      .onReceive(NotificationCenter.default.publisher(for: UIApplication.willResignActiveNotification)) { _ in session.cover(true) }
      .onReceive(NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)) { _ in session.leave() }
      .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in session.back() }
  }
}

// MARK: - Sign-in

private struct RemoteSignIn: View {
  let session: RemoteSession
  let close: () -> Void
  @AppStorage("macScreenHost") private var kept = ""
  @AppStorage("macScreenUser") private var user = ""
  @State private var password = ""
  @State private var keep = false
  @State private var saved = false
  /// Paired with "Jeff Bildschirm" there: the stream needs no name and password.
  @State private var paired = false
  @State private var asked = false
  @State private var note: String?
  @FocusState private var focus: Field?
  private enum Field { case host, user, password }

  /// From ios/Local.xcconfig (gitignored), like the server's address.
  private static func preset(_ key: String) -> String { (Bundle.main.object(forInfoDictionaryKey: key) as? String ?? "").trimmingCharacters(in: .whitespaces) }
  private var host: String { let h = kept.trimmingCharacters(in: .whitespaces); return h.isEmpty ? Self.preset("JeffMacHost") : h }

  var body: some View {
    NavigationStack {
      Form {
        if case .failed(let f) = session.phase {
          Section {
            VStack(alignment: .leading, spacing: T.s1) {
              Text(f.title).font(.headline).foregroundStyle(T.ink)
              Text(f.text).font(T.ui).foregroundStyle(T.ink2)
            }
            .accessibilityElement(children: .combine)
          }
        }
        Section {
          TextField("Adresse", text: $kept, prompt: Text(Self.preset("JeffMacHost").isEmpty ? "100.…" : Self.preset("JeffMacHost")))
            .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled().focused($focus, equals: .host)
        } header: { Text("Adresse in Tailscale") }
        if paired, !saved {
          Section {
            Button("Mit gekoppeltem MacBook verbinden") { Task { await useSaved() } }.disabled(session.busy).accessibilityIdentifier("macStream")
          } footer: { Text("Der schnelle Stream braucht kein Passwort. Für den Sperrbildschirm meldest du dich unten an.") }
        }
        if saved {
          Section {
            Button("Mit gespeicherter Anmeldung verbinden") { Task { await useSaved() } }.disabled(session.busy)
            Button("Gespeicherte Anmeldung löschen", role: .destructive) { MacLoginStore.delete(host); saved = false }
          } footer: { if let note { Text(note) } }
        } else {
          Section {
            TextField("Benutzername am Mac", text: $user)
              .textInputAutocapitalization(.never).autocorrectionDisabled().focused($focus, equals: .user)
              .submitLabel(.next).onSubmit { focus = .password }
            SecureField("Passwort am Mac", text: $password).focused($focus, equals: .password).submitLabel(.go).onSubmit(connect)
              .accessibilityIdentifier("macPassword")
            Toggle("Auf diesem \(Device.kind) merken", isOn: $keep).toggleStyle(InkSwitch())
          } header: { Text("Anmeldung am Mac") } footer: {
            Text(note ?? "Das Passwort geht nur über Tailscale an den Mac. Gemerkt liegt es im Schlüsselbund dieses \(Device.kind == "iPad" ? "iPads" : "iPhones"), hinter Face ID oder Touch ID.")
          }
        }
      }
      .scrollContentBackground(.hidden).frame(maxWidth: T.readWidth).frame(maxWidth: .infinity).background(T.ground)
      .scrollDismissesKeyboard(.interactively)
      .safeAreaInset(edge: .bottom, spacing: 0) { foot }
      .navigationTitle("MacBook").navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Schließen", action: close) } }
    }
    .onAppear {
      if user.isEmpty { user = Self.preset("JeffMacUser") }
      look()
      // Kept: straight to the face, but only on the way in, never again after a failure.
      if saved || paired, !asked, session.phase == .idle { asked = true; Task { await useSaved() } }
    }
    .onChange(of: host) { look() }
  }
  private func look() { saved = MacLoginStore.has(host); paired = StreamPinStore.has(host) }

  @ViewBuilder private var foot: some View {
    HStack(spacing: T.gapBar) {
      if session.busy {
        Spinner(size: 16)
        Text(session.phase == .signingIn ? "Meldet sich an …" : session.waits ? "Das MacBook ist noch nicht bereit, neuer Versuch …" : "Verbindet …").font(T.ui).foregroundStyle(T.ink2)
        Spacer(minLength: 0)
        Button("Abbrechen") { session.disconnect() }.buttonStyle(PillButtonStyle(primary: false))
      } else if !saved {
        Button(action: connect) { Text("Verbinden").frame(maxWidth: .infinity) }
          .buttonStyle(PillButtonStyle()).disabled(!ready).opacity(ready ? 1 : 0.4)
          .accessibilityIdentifier("macConnect")
      }
    }
    .frame(maxWidth: T.readWidth).padding(.horizontal, T.pad).padding(.vertical, T.s2).frame(maxWidth: .infinity).background(T.ground)
  }

  private var ready: Bool { !host.isEmpty && !user.trimmingCharacters(in: .whitespaces).isEmpty && !password.isEmpty && !session.busy }

  private func connect() {
    guard ready else { return }
    focus = nil; note = nil
    let login = MacLogin(user: user.trimmingCharacters(in: .whitespaces), password: password), host = host, keep = keep
    password = ""
    let go = { (pin: StreamPin?) in
      session.connect(host: host, login: login, pin: pin) {
        guard keep else { return }
        // Without Face ID, Touch ID or a code there is no safe place: then it is not kept, and he types it next time.
        do { try MacLoginStore.save(login, for: host) } catch { session.keepFailed = true }
      }
    }
    // Paired: the stream comes back by itself once he has unlocked the Mac. Without his face it stays with Screen Sharing.
    if paired { Task { go(try? await StreamPinStore.load(host)) } } else { go(nil) }
  }

  private func useSaved() async {
    note = nil
    // One look for both: what the stream needs, and the login for when it is not there.
    let face = FaceVault.Face(), pin: StreamPin?
    do { pin = paired ? try await StreamPinStore.load(host, face) : nil } catch FaceVault.Failure.cancelled { return } catch { pin = nil; paired = StreamPinStore.has(host) }
    if !saved, let pin { return session.connect(host: host, login: nil, pin: pin) }
    guard saved else { note = "Die Kopplung gilt nicht mehr. Melde dich an und kopple neu."; return }
    do { session.connect(host: host, login: try await MacLoginStore.load(host, face), pin: pin) } catch FaceVault.Failure.cancelled {} catch FaceVault.Failure.gone {
      MacLoginStore.delete(host); saved = false
      note = "Die gespeicherte Anmeldung gilt nicht mehr. Gib das Passwort neu ein."
    } catch { note = "Face ID oder Touch ID ging gerade nicht. Versuch es noch einmal oder lösch die Anmeldung und tipp das Passwort." }
  }
}

// MARK: - The Mac's screen

struct RemoteDesk: View {
  @Bindable var session: RemoteSession
  @State private var canvas = CanvasController()
  @State private var typing = false
  @State private var help = false
  @State private var ask: Ask?
  @State private var showAsk = false
  /// The whole picture is a trackpad that moves the Mac's pointer; else a tap lands under the finger. Kept on this device.
  @AppStorage("macScreenTrackpad") private var trackpad = false
  /// Delay, data, pictures and size under the picture. Kept on this device.
  @AppStorage("macScreenGauge") private var gauge = false
  private enum Ask { case unlock, unpair, paste(String) }
  @Environment(\.verticalSizeClass) private var high
  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    // On a phone held sideways the bar stands at the side, where the Mac's wide picture leaves room anyway.
    let side = high == .compact
    let layout = side ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
    layout {
      bar(side)
      VStack(spacing: 0) {
        if let n = session.news { RemoteNews(session: session, news: n).transition(.opacity) }
        RemoteCanvas(session: session, controller: canvas, mode: trackpad ? .trackpad : .touch)
          .overlay { cover }
          .clipped()
        if gauge { RemoteGauge(session: session) }
        if typing { RemoteKeyRow(session: session) { typing = false } }
      }
      .background(alignment: .bottom) { KeyboardCapture(session: session, active: typing) { typing = false }.frame(width: 1, height: 1).opacity(0.02) }
    }
    .background(Color.black.ignoresSafeArea())
    .environment(\.colorScheme, .dark)
    .persistentSystemOverlays(.hidden)
    .defersSystemGestures(on: .bottom)
    .sheet(isPresented: $help) { RemoteHelp(trackpad: trackpad) }
    // With a keyboard attached he types at once.
    .onChange(of: gauge, initial: true) { session.gauges = gauge }
    .onAppear { if GCKeyboard.coalesced != nil { typing = true } }
    .onReceive(NotificationCenter.default.publisher(for: .GCKeyboardDidConnect)) { _ in typing = true }
    .alert(askTitle, isPresented: $showAsk, presenting: ask) { a in
      switch a {
      case .unlock: Button("Passwort tippen") { session.unlock() }
      case .unpair: Button("Kopplung löschen", role: .destructive) { session.unpair() }
      case .paste(let t): Button("Tippen") { session.paste(t) }
      }
      Button("Abbrechen", role: .cancel) {}
    } message: { a in
      switch a {
      case .unlock: Text("Nur am Sperrbildschirm. Jeff tippt dein Mac-Passwort in das Feld, das am Mac gerade aktiv ist, und drückt den Zeilenschalter.")
      case .unpair: Text("Der schnelle Stream geht dann erst nach neuem Koppeln wieder. Die Bildschirmfreigabe bleibt. Nimm das \(Device.kind) auch am Mac in Jeff Bildschirm von der Liste.")
      case .paste(let t): Text(Self.pasteNote(t))
      }
    }
    .alert("Passwort nicht gemerkt", isPresented: $session.keepFailed) { Button("Schließen", role: .cancel) {} } message: {
      Text("Dafür braucht dieses \(Device.kind) einen Code und Face ID oder Touch ID.")
    }
  }

  private var askTitle: String { switch ask { case .unlock: "Mac entsperren?"; case .unpair: "Kopplung löschen?"; default: "Text am Mac tippen?" } }
  static func pasteNote(_ t: String) -> String {
    let cut = t.count > RemoteSession.most ? " Nur die ersten 10.000 kommen an." : ""
    return "\(t.count.formatted(.number.locale(Locale(identifier: "de")))) Zeichen in das Feld, das am Mac gerade aktiv ist. Zeilenumbrüche tippt Jeff mit Umschalt und Zeilenschalter.\(cut)"
  }
  /// Short text at once; long text or lines first a question, since it goes wherever the Mac's cursor is.
  private func paste() {
    guard let t = UIPasteboard.general.string, !t.isEmpty else { return }
    if t.count > 200 || t.contains(where: \.isNewline) { ask = .paste(t); showAsk = true } else { session.paste(t) }
  }

  private func bar(_ side: Bool) -> some View {
    let layout = side ? AnyLayout(VStackLayout(spacing: T.gap)) : AnyLayout(HStackLayout(spacing: T.gap))
    return layout {
      Button { session.disconnect() } label: {
        if side { RoundIcon(icon: "xmark") } else { Text("Trennen") }
      }
      .buttonStyle(DeskLeave(side: side)).accessibilityLabel("Trennen").accessibilityIdentifier("macLeave")
      .windowButtons()
      Spacer(minLength: 0)
      if canvas.isZoomed { RoundButton(icon: "arrow.down.right.and.arrow.up.left", label: "Ganzer Bildschirm") { canvas.toggleZoom() }.transition(still ? .opacity : .scale(scale: 0.25).combined(with: .opacity)) }
      RoundButton(icon: typing ? "keyboard.chevron.compact.down" : "keyboard", label: typing ? "Tastatur ausblenden" : "Tastatur") { typing.toggle() }
        .contentTransition(still ? .opacity : .symbolEffect(.replace))
        .accessibilityIdentifier("macKeyboard")
      Menu {
        if session.way == .stream, session.streams.count > 1 {
          Picker("Bildschirm", selection: Binding(get: { session.streamedScreen ?? 0 }, set: { id in if let s = session.streams.first(where: { $0.id == id }) { session.choose(stream: s) } })) {
            ForEach(session.streams, id: \.id) { Label($0.name, systemImage: "display").tag($0.id) }
          }
        } else if !session.screens.isEmpty {
          Picker("Bildschirm", selection: Binding(get: { session.chosen?.name ?? "" }, set: { n in session.choose(session.screens.first { $0.name == n }) })) {
            Label("Alle Bildschirme", systemImage: "rectangle.split.2x1").tag("")
            ForEach(session.screens, id: \.name) { Label($0.name, systemImage: "display").tag($0.name) }
          }
        }
        Section {
          Toggle("Trackpad", systemImage: "rectangle.and.hand.point.up.left", isOn: $trackpad)
          if session.paired { Toggle("Schneller Stream", systemImage: "bolt", isOn: Binding(get: { session.wantsStream }, set: { session.stream($0) })) } else {
            Button("Schnellen Stream einrichten", systemImage: "bolt") { session.pair() }
          }
          if session.way == .sharing { Picker(selection: Binding(get: { session.saving }, set: { session.save($0) })) {
            Text("Automatisch").tag(RemoteSaving.auto); Text("An").tag(RemoteSaving.on); Text("Aus").tag(RemoteSaving.off)
          } label: { Label("Sparsam", systemImage: "tortoise") }.pickerStyle(.menu) }
          Toggle("Messwerte", systemImage: "gauge.with.needle", isOn: $gauge)
        }
        Section {
          Button("Text einfügen", systemImage: "doc.on.clipboard", action: paste)
          if session.way == .sharing { Button("Mac entsperren", systemImage: "lock.open") { ask = .unlock; showAsk = true } }
        }
        Button("Bild neu laden", systemImage: "arrow.clockwise") { session.refresh() }
        Button("Gesten", systemImage: "hand.tap") { help = true }
        if session.paired { Button("Kopplung löschen", systemImage: "minus.circle", role: .destructive) { ask = .unpair; showAsk = true } }
      } label: { RoundIcon(icon: "ellipsis") }
      .accessibilityLabel("Mehr")
    }
    .animation(.snappy(duration: 0.2), value: canvas.isZoomed).animation(.snappy(duration: 0.2), value: typing)
    .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    .padding(.horizontal, side ? T.s2 : T.pad).padding(.vertical, side ? T.s2 : T.s1)
  }

  @ViewBuilder private var cover: some View {
    if session.covered { Color.black } else if session.phase != .connected || !session.hasPicture {
      VStack(spacing: T.gapBar) {
        Spinner(size: 20)
        Text(session.phase == .connected ? "Lädt das Bild …" : "Verbindet neu …").font(T.ui).foregroundStyle(T.ink)
      }
      .padding(T.padCard).background(T.surface, in: RoundedRectangle(cornerRadius: T.startCard, style: .continuous))
      .accessibilityElement(children: .combine)
    }
  }
}

/// What the stream has to say, in a line between the bar and the picture: it never covers the Mac, where he confirms the digits.
struct RemoteNews: View {
  let session: RemoteSession
  let news: RemoteSession.News
  var body: some View {
    // Beside each other where there is room, else the buttons under the words.
    ViewThatFits(in: .horizontal) {
      HStack(spacing: T.gapBar) { words.fixedSize(); Spacer(minLength: 0); buttons }
      VStack(alignment: .leading, spacing: T.s1) { words; HStack(spacing: T.gapBar) { Spacer(minLength: 0); buttons } }
    }
    .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    .padding(.horizontal, T.pad).padding(.vertical, T.s1).frame(maxWidth: .infinity).background(T.ground)
    .accessibilityElement(children: .contain).accessibilityIdentifier("macNews")
    .task(id: news) {
      guard news == .paired else { return }
      try? await Task.sleep(for: .seconds(4))
      if !Task.isCancelled, session.news == .paired { session.dismissNews() }
    }
  }
  @ViewBuilder private var words: some View {
    switch news {
    case .searching: HStack(spacing: T.gap) { Spinner(size: 16); line("Sucht Jeff Bildschirm am MacBook …") }
    case .code(let c): HStack(spacing: T.gapBar) { digits(c); line("Steht am MacBook derselbe Code?") }
    case .confirmed(let c): HStack(spacing: T.gapBar) { digits(c); line("Klick jetzt am MacBook auf „Ja, koppeln“.") }
    case .paired: line("Gekoppelt. Der Stream startet …")
    case .note(let t): line(t)
    }
  }
  private func line(_ t: String) -> some View { Text(t).font(T.ui).foregroundStyle(T.ink).fixedSize(horizontal: false, vertical: true) }
  private func digits(_ c: String) -> some View {
    Text(c).font(.title2.weight(.semibold).monospacedDigit()).foregroundStyle(T.ink).fixedSize().accessibilityLabel(c.map { String($0) }.joined(separator: " "))
  }
  @ViewBuilder private var buttons: some View {
    switch news {
    case .code:
      Button("Nein") { session.dismissNews() }.buttonStyle(PillButtonStyle(primary: false))
      Button("Ja") { session.confirmPair() }.buttonStyle(PillButtonStyle()).accessibilityIdentifier("macPairYes")
    case .searching, .confirmed: Button("Abbrechen") { session.dismissNews() }.buttonStyle(PillButtonStyle(primary: false))
    case .paired: EmptyView()
    case .note: Button("Schließen") { session.dismissNews() }.buttonStyle(PillButtonStyle(primary: false))
    }
  }
}

/// How the way to the Mac is doing, in one line under the picture (never on it). Numbers only, gone with the screen.
struct RemoteGauge: View {
  let session: RemoteSession
  var body: some View {
    let r = session.reading
    ViewThatFits(in: .horizontal) { line(Self.words(r, long: true) + way); line(Self.words(r, long: false) + way) }
      .font(.caption.monospacedDigit()).foregroundStyle(T.ink2).lineLimit(1)
      .dynamicTypeSize(...DynamicTypeSize.xxLarge)
      .padding(.horizontal, T.pad).padding(.vertical, T.s1).frame(maxWidth: .infinity)
      .background(T.ground)
      .accessibilityElement(children: .ignore).accessibilityLabel("Messwerte").accessibilityValue(Self.words(r, long: true).joined(separator: ", "))
      .accessibilityIdentifier("macGauge")
  }
  private var way: [String] { session.way == .stream ? ["Stream"] : [] }
  private func line(_ w: [String]) -> some View { Text(w.joined(separator: " · ")).minimumScaleFactor(0.8) }

  static func words(_ r: RemoteReading?, long: Bool) -> [String] {
    guard let r else { return ["Misst …"] }
    let de = Locale(identifier: "de"), mbit = r.bytes * 8 / 1_000_000
    let size = { (s: CGSize) in "\(Int(s.width)) × \(Int(s.height))" }
    let less = r.sent.width + 1 < r.whole.width
    return [
      r.delay.map { "\(Int(($0 * 1000).rounded())) ms" } ?? "– ms",
      "\(mbit.formatted(.number.precision(.fractionLength(1)).locale(de))) Mbit/s",
      "\(r.pictures.formatted(.number.precision(.fractionLength(0...1)).locale(de))) Bilder/s",
      r.whole.width > 0 ? size(r.sent) + (less && long ? " von " + size(r.whole) : "") : "–",
    ] + (r.saving ? ["Sparsam"] : [])
  }
}

private struct DeskLeave: ButtonStyle {
  let side: Bool
  func makeBody(configuration c: Configuration) -> some View {
    if side { c.label } else { PillButtonStyle(primary: false).makeBody(configuration: c) }
  }
}

/// The Mac's keys a touch keyboard lacks. A modifier counts for the next key or click; a second tap holds it.
struct RemoteKeyRow: View {
  let session: RemoteSession
  let done: () -> Void
  var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: T.gapDense) {
        ForEach(RemoteModifier.allCases) { m in
          let s = session.modifiers[m]
          Button { session.tap(m) } label: { Text(m.symbol).underline(s == .locked) }
            .buttonStyle(KeyCap(on: s != .off))
            .accessibilityLabel(m.name)
            .accessibilityValue(s == .off ? "Aus" : s == .once ? "Für die nächste Taste" : "Gehalten")
        }
        key("Esc", "Escape", RemoteKey.escape)
        key("Tab", "Tabulator", RemoteKey.tab)
        symbol("arrow.left", "Pfeil links", RemoteKey.left)
        symbol("arrow.up", "Pfeil hoch", RemoteKey.up)
        symbol("arrow.down", "Pfeil runter", RemoteKey.down)
        symbol("arrow.right", "Pfeil rechts", RemoteKey.right)
        symbol("delete.right", "Vorwärts löschen", RemoteKey.forwardDelete)
        symbol("return", "Zeilenschalter", RemoteKey.returnKey)
      }
      .padding(.horizontal, T.pad).padding(.vertical, T.s1)
    }
    .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    .background(T.ground)
  }
  private func key(_ t: String, _ label: String, _ k: UInt32) -> some View {
    Button { session.key(k) } label: { Text(t) }.buttonStyle(KeyCap()).buttonRepeatBehavior(.enabled).accessibilityLabel(label)
  }
  private func symbol(_ t: String, _ label: String, _ k: UInt32) -> some View {
    Button { session.key(k) } label: { Image(systemName: t) }.buttonStyle(KeyCap()).buttonRepeatBehavior(.enabled).accessibilityLabel(label)
  }
}

private struct KeyCap: ButtonStyle {
  var on = false
  @Environment(\.accessibilityReduceMotion) private var still
  func makeBody(configuration c: Configuration) -> some View {
    c.label.font(.body.weight(.medium)).foregroundStyle(on ? T.onInk : T.ink)
      .padding(.horizontal, T.padCtl).frame(minWidth: T.round, minHeight: T.round)
      .background(on ? T.ink : T.chip, in: RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous))
      .opacity(c.isPressed ? 0.7 : 1).scaleEffect(c.isPressed && !still ? 0.96 : 1)
      .animation(.snappy(duration: 0.15), value: c.isPressed)
      .contentShape(Rectangle())
  }
}

private struct RemoteHelp: View {
  @Environment(\.dismiss) private var dismiss
  let trackpad: Bool
  private var rows: [(String, String)] { (trackpad ? Self.pad : Self.touch) + (Device.kind == "iPad" ? Self.pencil : []) }
  private static let pencil = [("Apple Pencil", "Tippen klickt, Ziehen zieht genau an der Spitze. Doppeltippen oder Drücken am Stift ist ein Rechtsklick. Druck und Neigung kommen am Mac nicht an.")]
  private static let pad = [
    ("Zeiger", "Mit einem Finger irgendwo wischen"), ("Klick", "Tippen"), ("Rechtsklick", "Mit zwei Fingern tippen"),
    ("Ziehen", "Halten, dann bewegen"), ("Scrollen", "Mit zwei Fingern wischen"), ("Zoomen", "Zwei Finger auseinander"),
    ("Mission Control", "Drei Finger nach oben"),
  ]
  private static let touch = [
    ("Klick", "Tippen"), ("Doppelklick", "Zweimal tippen"), ("Rechtsklick", "Halten und loslassen, oder mit zwei Fingern tippen"),
    ("Ziehen", "Halten, dann bewegen"), ("Scrollen", "Mit einem oder zwei Fingern wischen"), ("Zoomen", "Zwei Finger auseinander"),
    ("Verschieben", "Gezoomt mit einem Finger wischen"), ("Mission Control", "Drei Finger nach oben"),
  ]
  var body: some View {
    NavigationStack {
      List(rows, id: \.0) { r in
        VStack(alignment: .leading, spacing: T.s1) { Text(r.0).foregroundStyle(T.ink); Text(r.1).font(T.ui).foregroundStyle(T.ink2) }
          .accessibilityElement(children: .combine)
      }
        .navigationTitle("Gesten").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Schließen") { dismiss() } } }
    }
    .presentationDetents([.medium, .large]).presentationBackground(T.ground)
  }
}
