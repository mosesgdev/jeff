import SwiftUI

struct SettingsView: View {
  @Environment(Store.self) private var store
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
          TextField(Server.base.absoluteString, text: $serverURL)
            .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
            .onChange(of: serverURL) { Device.installCookie() }
        } header: { Text("Server") } footer: {
          Text("Leer lassen für den Standard: Mini 1 im Tailnet. Tailscale muss auf dem iPhone an sein.")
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
        } header: { Text("iPhone koppeln") } footer: {
          if !paired { Text("Am Mac in Jeff: Menü unten links → iPhone koppeln. Der Code gilt 10 Minuten.") }
        }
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
