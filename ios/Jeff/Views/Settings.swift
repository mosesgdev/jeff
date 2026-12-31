import SwiftUI

struct SettingsView: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @Environment(\.dismiss) private var dismiss
  @AppStorage("serverURL") private var serverURL = ""
  @State private var code = ""
  @State private var paired = Device.paired
  @State private var busy = false
  @State private var message: String?

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Button {
            dismiss()
            // Only one of the two can be up.
            Task { try? await Task.sleep(for: .milliseconds(400)); nav.remote = true }
          } label: { Label("MacBook-Bildschirm", systemImage: "laptopcomputer").foregroundStyle(T.ink) }
        }
        Section {
          TextField(Server.base.absoluteString, text: $serverURL)
            .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
            .onChange(of: serverURL) { Device.installCookie() }
        } header: { Text("Server") } footer: {
          Text("Leer lassen für den Standard: Mini 1 im Tailnet. Tailscale muss auf dem \(Device.kind) an sein.")
        }
        Section {
          if paired {
            LabeledContent("Kopplung", value: "Gekoppelt")
            Button("Kopplung aufheben", role: .destructive) { Device.unpair(); paired = false }
          } else {
            TextField("Code vom Mac", text: $code)
              .keyboardType(.numberPad).textContentType(.oneTimeCode)
            Button(busy ? "Koppelt …" : "Koppeln") { Task { await pair() } }
              .disabled(code.count < 6 || busy)
          }
          if let message { Text(message).font(.footnote).foregroundStyle(.secondary) }
        } header: { Text("\(Device.kind) koppeln") } footer: {
          if !paired { Text("Am Mac in Jeff: Menü unten links → iPhone koppeln. Der Code gilt 10 Minuten.") }
        }
        QuietSection()
        Section {
          LabeledContent("Verbindung", value: store.online ? "Live" : "Getrennt")
          LabeledContent("Sessions", value: "\(store.sessions.count)")
        }
      }
      .scrollContentBackground(.hidden)
      .background(T.ground)
      .listRowBackground(T.surface)
      .navigationTitle("Einstellungen")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button("Fertig") { Task { await store.refresh() }; dismiss() }
        }
      }
    }
  }

  private func pair() async {
    busy = true
    defer { busy = false }
    do {
      try await Device.pair(code: code)
      paired = true
      code = ""
      message = "Gekoppelt."
      await store.refresh()
    } catch {
      message = error.localizedDescription
    }
  }
}

/// Ruhezeiten for notifications: at night only Freigaben and failures (server/notify/quiet.ts). Kept on the server,
/// the same setting as on the Mac (Aussehen → Mitteilungen).
struct QuietSection: View {
  struct Quiet: Codable, Equatable { var on: Bool; var from: String; var to: String; var tz: String }
  struct Settings: Codable { let quiet: Quiet }
  @State private var q: Quiet?
  @State private var error: String?

  var body: some View {
    Section {
      if let q {
        Toggle("Ruhezeiten", isOn: Binding(get: { q.on }, set: { v in save(["on": v]) })).toggleStyle(InkSwitch())
        if q.on {
          DatePicker("Von", selection: time(\.from), displayedComponents: .hourAndMinute)
          DatePicker("Bis", selection: time(\.to), displayedComponents: .hourAndMinute)
        }
      } else {
        Text(error ?? "Lädt …").foregroundStyle(.secondary)
      }
    } header: { Text("Mitteilungen") } footer: {
      Text(q?.on == false ? "Mitteilungen kommen rund um die Uhr." : "In der Ruhezeit nur Freigaben und Fehler, auf \(Device.kind == "iPad" ? "iPad, iPhone" : "iPhone") und Mac.")
    }
    .task { await load() }
  }

  private func load() async {
    do { q = try await API.get("/api/notify/settings", as: Settings.self).quiet } catch { self.error = error.localizedDescription }
  }

  /// "22:00" ⇄ a date today at that time (the picker's value).
  private func time(_ k: WritableKeyPath<Quiet, String>) -> Binding<Date> {
    Binding(
      get: {
        let p = (q?[keyPath: k] ?? "00:00").split(separator: ":").compactMap { Int($0) }
        return Calendar.current.date(bySettingHour: p.first ?? 0, minute: p.last ?? 0, second: 0, of: .now) ?? .now
      },
      set: { d in
        let c = Calendar.current.dateComponents([.hour, .minute], from: d)
        save([k == \Quiet.from ? "from" : "to": String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)])
      }
    )
  }

  private func save(_ patch: [String: any Sendable]) {
    Task {
      do {
        let data = try await API.post("/api/notify/settings", ["quiet": patch])
        q = try JSONDecoder().decode(Settings.self, from: data).quiet
      } catch { self.error = error.localizedDescription }
    }
  }
}
