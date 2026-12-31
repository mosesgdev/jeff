// The window: three large steps, then the devices. Every step says what he presses and what happens then.
import SwiftUI

struct SetupView: View {
  let model: Model
  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      VStack(alignment: .leading, spacing: 4) {
        Text(model.done ? "Alles bereit" : "In drei Schritten bereit").font(.title.weight(.semibold))
        Text("Damit siehst und bedienst du diesen Mac in Jeff auf deinem iPad und iPhone, auch über eine langsame Verbindung.")
          .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
      }
      if model.noKeychain { Text("Der Schlüsselbund dieses Mac antwortet nicht. Ohne ihn lässt Jeff Bildschirm kein Gerät herein. Entsperr ihn und starte das Programm neu.").foregroundStyle(.red).fixedSize(horizontal: false, vertical: true) }
      VStack(spacing: 10) {
        Step(n: 1, done: model.capture, title: "Bildschirm zeigen",
          text: !model.askedCapture ? "macOS fragt danach. Schalte „Jeff Bildschirm“ in der Liste ein." : "Schalte „Jeff Bildschirm“ in den Systemeinstellungen ein. Bleibt der Schritt danach offen, starte nur dieses Programm neu.") {
          Button(model.askedCapture ? "Einstellungen öffnen" : "Erlauben") { model.allowCapture() }.buttonStyle(Big(first: !model.askedCapture))
          if model.askedCapture { Button("Programm neu starten") { model.restart() }.buttonStyle(Big(first: true)) }
        }
        Step(n: 2, done: model.input, title: "Maus und Tastatur", text: "Schalte „Jeff Bildschirm“ unter Bedienungshilfen ein.") {
          Button(model.askedInput ? "Einstellungen öffnen" : "Erlauben") { model.allowInput() }.buttonStyle(Big(first: model.capture))
        }
        pairing
      }
      if !model.devices.isEmpty {
        VStack(alignment: .leading, spacing: 8) {
          Text("Gekoppelte Geräte").font(.headline)
          ForEach(model.devices) { d in
            HStack {
              Text(d.name).lineLimit(1)
              Text("seit \(d.since.formatted(.dateTime.day().month(.wide).locale(Locale(identifier: "de"))))").foregroundStyle(.secondary)
              Spacer()
              Button("Entfernen", role: .destructive) { model.remove(d) }.accessibilityLabel("\(d.name) entfernen")
            }
            .frame(minHeight: 32)
          }
        }
      }
      Toggle("Beim Anmelden am Mac starten", isOn: Binding(get: { model.atLogin }, set: { model.setAtLogin($0) })).toggleStyle(.switch)
    }
    .padding(.horizontal, 28).padding(.top, 36).padding(.bottom, 28).frame(width: 540)
  }

  @ViewBuilder private var pairing: some View {
    let s = model.status
    if let code = s.code {
      VStack(alignment: .leading, spacing: 14) {
        Text("Steht auf deinem Gerät derselbe Code?").font(.headline)
        Text(code).font(.system(size: 52, weight: .semibold, design: .rounded).monospacedDigit()).frame(maxWidth: .infinity)
          .accessibilityLabel(code.map { String($0) }.joined(separator: " "))
        HStack(spacing: 10) {
          Button("Nein, abbrechen") { model.server?.closePairing() }.buttonStyle(Big(first: false))
          Button("Ja, koppeln") { model.server?.confirmPairing() }.buttonStyle(Big(first: true))
        }
        Text("Bestätige den Code auch auf dem Gerät.").foregroundStyle(.secondary)
      }
      .padding(18).background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    } else {
      Step(n: 3, done: !model.devices.isEmpty && !s.asks, title: s.asks ? "Wartet auf dein Gerät" : model.devices.isEmpty ? "iPad oder iPhone koppeln" : "Weiteres Gerät koppeln",
        text: s.asks ? "Tipp in Jeff am MacBook-Bildschirm auf „…“ und „Schnellen Stream einrichten“. Offen für drei Minuten."
          : s.pairFailed ? "Die Kopplung kam nicht zustande. Starte sie noch einmal." : s.pairedNow.map { "\($0) ist gekoppelt." } ?? "Nur gekoppelte Geräte sehen und bedienen diesen Mac.",
        always: true) {
        if s.asks { Button("Abbrechen") { model.server?.closePairing() }.buttonStyle(Big(first: false)) } else {
          Button("Koppeln") { model.server?.openPairing() }.buttonStyle(Big(first: model.capture && model.input && model.devices.isEmpty)).disabled(model.noKeychain)
        }
      }
    }
  }
}

private struct Step<Actions: View>: View {
  let n: Int, done: Bool, title: String, text: String
  var always = false
  @ViewBuilder let actions: Actions
  var body: some View {
    HStack(alignment: .top, spacing: 14) {
      ZStack {
        Circle().fill(done ? AnyShapeStyle(.green) : AnyShapeStyle(.quaternary))
        if done { Image(systemName: "checkmark").font(.body.weight(.bold)).foregroundStyle(.white) } else { Text("\(n)").font(.body.weight(.semibold).monospacedDigit()) }
      }
      .frame(width: 30, height: 30).accessibilityLabel(done ? "Schritt \(n), erledigt" : "Schritt \(n)")
      VStack(alignment: .leading, spacing: 4) {
        Text(title).font(.headline).frame(minHeight: 30)
        if !done || always { Text(text).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
        if !done || always { HStack(spacing: 10) { actions }.padding(.top, 8) }
      }
      Spacer(minLength: 0)
    }
    .padding(18).background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
  }
}

/// Large enough to hit from an iPad over a slow picture.
private struct Big: ButtonStyle {
  let first: Bool
  @Environment(\.accessibilityReduceMotion) private var still
  @Environment(\.isEnabled) private var on
  func makeBody(configuration c: Configuration) -> some View {
    c.label.font(.body.weight(.semibold)).padding(.horizontal, 20).frame(minWidth: 150, minHeight: 44)
      .foregroundStyle(first ? AnyShapeStyle(.background) : AnyShapeStyle(.primary))
      .background(first ? AnyShapeStyle(.primary) : AnyShapeStyle(.quaternary), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
      .opacity(on ? (c.isPressed ? 0.8 : 1) : 0.4).scaleEffect(c.isPressed && !still ? 0.96 : 1).animation(.snappy(duration: 0.15), value: c.isPressed)
      .contentShape(Rectangle())
  }
}

/// While the screen is shown to a device.
struct SignView: View {
  let name: String
  let stop: () -> Void
  var body: some View {
    HStack(spacing: 10) {
      Circle().fill(.red).frame(width: 9, height: 9)
      Text("\(name) sieht diesen Bildschirm").lineLimit(1).truncationMode(.middle).frame(maxWidth: 340)
      Button("Beenden", action: stop).buttonStyle(.plain).fontWeight(.semibold).padding(.horizontal, 10).frame(minHeight: 28).background(.white.opacity(0.18), in: Capsule()).contentShape(Capsule())
    }
    .foregroundStyle(.white).padding(.leading, 14).padding(.trailing, 5).padding(.vertical, 5)
    .background(Color(white: 0.12), in: Capsule()).fixedSize()
    .accessibilityElement(children: .contain)
  }
}
