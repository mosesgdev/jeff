// Einstellungen: the three shortcuts (click, then press the new combination), Bedienungshilfen, the clipboard
// history, the server and starting at login. A plain titled window, calm, no tabs.
import AppKit
import ServiceManagement
import SwiftUI

struct SettingsView: View {
  let core: AppCore
  @State private var trusted = Access.trusted
  @State private var count = 0
  @State private var server = UserDefaults.standard.string(forKey: "serverURL") ?? ""
  @State private var login = SMAppService.mainApp.status == .enabled
  private let tick = Timer.publish(every: 1.5, on: .main, in: .common).autoconnect()

  var body: some View {
    Form {
      Section("Kürzel") {
        ShortcutRow(title: "Launcher", id: .launcher, core: core)
        ShortcutRow(title: "Fenster wechseln", id: .switcher, core: core)
        ShortcutRow(title: "Zwischenablage", id: .clipboard, core: core)
        ShortcutRow(title: "Markierten Text bearbeiten", id: .textActions, core: core)
        ShortcutRow(title: "Farbe aufnehmen", id: .colorPicker, core: core)
        ShortcutRow(title: "Jeff anrufen / Auflegen", id: .call, core: core)
      }
      Section("Bedienungshilfen") {
        HStack {
          Label(trusted ? "Erlaubt" : "Nicht erlaubt", systemImage: trusted ? "checkmark.circle" : "circle")
            .foregroundStyle(trusted ? M.ink : M.ink2)
          Spacer()
          if !trusted { Button("Systemeinstellungen öffnen") { Access.prompt(); Access.openSettings() } }
        }
        Text("Nur zum Einfügen in die vorherige App und um einzelne Fenster zu listen. Ohne sie kopiert ↵ nur.")
          .font(.caption).foregroundStyle(.secondary)
      }
      Section("Zwischenablage") {
        HStack {
          Text("\(count) Einträge, nur auf diesem Mac. Passwörter werden nie gespeichert.")
          Spacer()
          Button("Verlauf leeren") { core.clipStore.clear(); count = core.clipStore.count }
        }
      }
      Section("Jeff") {
        TextField("Server", text: $server, prompt: Text("http://127.0.0.1:4410"))
          .onSubmit {
            let t = server.trimmingCharacters(in: .whitespaces)
            if t.isEmpty { UserDefaults.standard.removeObject(forKey: "serverURL") } else { UserDefaults.standard.set(t, forKey: "serverURL") }
            Task { await core.jeff.refresh() }
          }
        Toggle("Bei der Anmeldung starten", isOn: $login)
          .onChange(of: login) { _, on in
            do { if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() } } catch { login = !on }
          }
      }
    }
    .formStyle(.grouped)
    .frame(width: 520)
    .onAppear { count = core.clipStore.count }
    .onReceive(tick) { _ in trusted = Access.trusted }
  }
}

/// One shortcut: its keys as a button; click, then press the new combination (Esc keeps the old one).
struct ShortcutRow: View {
  let title: String
  let id: Shortcuts.Id
  let core: AppCore
  @State private var recording = false
  @State private var current: KeyShortcut = .launcher
  @State private var monitor: Any?

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
    HStack {
      Text(title)
      Spacer()
      Button(recording ? "Kürzel drücken …" : current.label) { recording ? stop() : start() }
        .frame(minWidth: 120)
      Button("Standard") {
        Shortcuts.set(id, nil)
        current = Shortcuts.get(id)
        core.registerHotKeys()
      }
      .buttonStyle(.borderless)
      .foregroundStyle(.secondary)
    }
    if !recording, let problem {
      Text(problem).font(.caption).foregroundStyle(M.red).fixedSize(horizontal: false, vertical: true)
    }
    }
    .onAppear { current = Shortcuts.get(id) }
    .onDisappear { stop() }
  }

  /// Why the shortcut may not fire: macOS keeps it (Spotlight on ⌘Space), or another app holds it.
  private var problem: String? {
    if current.systemReserved {
      return current == KeyShortcut(keyCode: 49, carbonModifiers: 256)
        ? "macOS nutzt ⌘Space noch für Spotlight. Systemeinstellungen → Tastatur → Tastaturkurzbefehle → Spotlight: „Spotlight-Suche einblenden“ ausschalten, oder hier ein anderes Kürzel wählen."
        : "macOS nutzt \(current.label) selbst (Systemeinstellungen → Tastatur → Tastaturkurzbefehle). Dort ausschalten oder hier ein anderes Kürzel wählen."
    }
    if core.hotKeys.refused.contains(id.rawValue) { return "\(current.label) ist von einer anderen App belegt. Bitte ein anderes Kürzel wählen." }
    return nil
  }

  private func start() {
    recording = true
    core.hotKeys.isPaused = true
    monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { e in
      if e.keyCode == 53 { stop(); return nil }  // Esc: keep the old one
      guard let k = KeyShortcut(event: e) else { return nil }
      Shortcuts.set(id, k)
      current = k
      stop()
      core.registerHotKeys()
      return nil
    }
  }

  private func stop() {
    if let monitor { NSEvent.removeMonitor(monitor) }
    monitor = nil
    recording = false
    core.hotKeys.isPaused = false
  }
}
