import SwiftUI

struct SettingsView: View {
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  @AppStorage("serverURL") private var serverURL = ""

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField(Server.base.absoluteString, text: $serverURL)
            .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
        } header: { Text("Server") } footer: {
          Text("Leer lassen für den Standard. Auf dem iPhone die Tailnet-Adresse von Mini 1.")
        }
        Section {
          LabeledContent("Verbindung", value: store.online ? "Live" : "Getrennt")
          LabeledContent("Sessions", value: "\(store.sessions.count)")
        }
      }
      .navigationTitle("Einstellungen")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button("Fertig") { Task { await store.refresh() }; dismiss() }
        }
      }
    }
  }
}
