// "MacBook": the Mac's own screen on the iPad and iPhone, over its built-in Screen Sharing and Tailscale (DESIGN.md §12
// "MacBook-Bildschirm"). First the sign-in, then the picture with a bar beside it that never lies on the Mac's menu bar.
import SwiftUI

struct RemoteScreen: View {
  @Environment(\.dismiss) private var dismiss
  @State private var session: RemoteSession
  init(session: RemoteSession? = nil) { _session = State(initialValue: session ?? RemoteSession()) }
  var body: some View {
    Group { if session.open { RemoteDesk(session: session) } else { RemoteSignIn(session: session) { dismiss() } } }
      .onAppear { RemoteTurn.set(true) }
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
      .scrollContentBackground(.hidden).background(T.ground)
      .scrollDismissesKeyboard(.interactively)
      .safeAreaInset(edge: .bottom, spacing: 0) { foot }
      .navigationTitle("MacBook").navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Schließen", action: close) } }
    }
    .onAppear {
      if user.isEmpty { user = Self.preset("JeffMacUser") }
      saved = MacLoginStore.has(host)
      // Kept: straight to the face, but only on the way in, never again after a failure.
      if saved, !asked, session.phase == .idle { asked = true; Task { await useSaved() } }
    }
    .onChange(of: host) { saved = MacLoginStore.has(host) }
  }

  @ViewBuilder private var foot: some View {
    HStack(spacing: T.gapBar) {
      if session.busy {
        Spinner(size: 16)
        Text(session.phase == .signingIn ? "Meldet sich an …" : "Verbindet …").font(T.ui).foregroundStyle(T.ink2)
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
    session.connect(host: host, login: login) {
      guard keep else { return }
      // Without Face ID, Touch ID or a code there is no safe place: then it is not kept, and he types it next time.
      do { try MacLoginStore.save(login, for: host) } catch { session.keepFailed = true }
    }
  }

  private func useSaved() async {
    note = nil
    do { session.connect(host: host, login: try await MacLoginStore.load(host)) } catch MacLoginStore.Failure.cancelled {} catch MacLoginStore.Failure.gone {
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
  @Environment(\.verticalSizeClass) private var high

  var body: some View {
    // On a phone held sideways the bar stands at the side, where the Mac's wide picture leaves room anyway.
    let side = high == .compact
    let layout = side ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
    layout {
      bar(side)
      VStack(spacing: 0) {
        RemoteCanvas(session: session, controller: canvas)
          .overlay { cover }
          .clipped()
        if typing { RemoteKeyRow(session: session) { typing = false } }
      }
      .background(alignment: .bottom) { KeyboardCapture(session: session, active: typing) { typing = false }.frame(width: 1, height: 1).opacity(0.02) }
    }
    .background(Color.black.ignoresSafeArea())
    .environment(\.colorScheme, .dark)
    .preferredColorScheme(.dark)
    .persistentSystemOverlays(.hidden)
    .defersSystemGestures(on: .bottom)
    .sheet(isPresented: $help) { RemoteHelp() }
    .alert("Passwort nicht gemerkt", isPresented: $session.keepFailed) { Button("Schließen", role: .cancel) {} } message: {
      Text("Dafür braucht dieses \(Device.kind) einen Code und Face ID oder Touch ID.")
    }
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
      if canvas.isZoomed { RoundButton(icon: "arrow.down.right.and.arrow.up.left", label: "Ganzer Bildschirm") { canvas.toggleZoom() } }
      RoundButton(icon: typing ? "keyboard.chevron.compact.down" : "keyboard", label: typing ? "Tastatur ausblenden" : "Tastatur") { typing.toggle() }
        .accessibilityIdentifier("macKeyboard")
      Menu {
        Button("Bild neu laden", systemImage: "arrow.clockwise") { session.refresh() }
        Button("Gesten", systemImage: "hand.tap") { help = true }
      } label: { RoundIcon(icon: "ellipsis") }
      .accessibilityLabel("Mehr")
    }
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
  func makeBody(configuration c: Configuration) -> some View {
    c.label.font(.body.weight(.medium)).foregroundStyle(on ? T.onInk : T.ink)
      .padding(.horizontal, T.padCtl).frame(minWidth: T.round, minHeight: T.round)
      .background(on ? T.ink : T.chip, in: RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous))
      .opacity(c.isPressed ? 0.6 : 1)
      .contentShape(Rectangle())
  }
}

private struct RemoteHelp: View {
  @Environment(\.dismiss) private var dismiss
  private let rows = [
    ("Klick", "Tippen"), ("Doppelklick", "Zweimal tippen"), ("Rechtsklick", "Halten und loslassen, oder mit zwei Fingern tippen"),
    ("Ziehen", "Halten, dann bewegen"), ("Scrollen", "Mit einem oder zwei Fingern wischen"), ("Zoomen", "Zwei Finger auseinander"),
    ("Verschieben", "Gezoomt mit einem Finger wischen"), ("Mission Control", "Drei Finger nach oben"),
  ]
  var body: some View {
    NavigationStack {
      List(rows, id: \.0) { r in LabeledContent(r.0) { Text(r.1).multilineTextAlignment(.trailing) } }
        .navigationTitle("Gesten").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Schließen") { dismiss() } } }
    }
    .presentationDetents([.medium, .large])
  }
}
