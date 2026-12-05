// The Eingang on the phone: who is waiting on Alex. "Braucht dich" (sessions) first, then mail from people.
import SwiftUI

struct EingangView: View {
  @Environment(Store.self) private var store
  @State private var settings = false

  var body: some View {
    NavigationStack {
      List {
        Section {
          Greeting()
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
        }
        if !store.braucht.isEmpty {
          Section("Braucht dich") {
            ForEach(store.braucht) { s in
              NavigationLink(value: s.id) { SessionRow(session: s) }
            }
          }
        }
        if !store.mailWaiting.isEmpty {
          Section("Mail") {
            ForEach(store.mailWaiting) { t in
              NavigationLink(value: t) { MailRow(thread: t) }
            }
          }
        }
      }
      .listStyle(.insetGrouped)
      .scrollContentBackground(.hidden)
      .background(T.ground)
      .navigationTitle("Eingang")
      .navigationDestination(for: String.self) { SessionView(id: $0) }
      .navigationDestination(for: MailThread.self) { MailThreadView(thread: $0) }
      .refreshable { await store.refresh() }
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          Button { settings = true } label: { Image(systemName: "gearshape") }
            .accessibilityLabel("Einstellungen")
        }
      }
      .sheet(isPresented: $settings) { SettingsView() }
    }
  }
}

struct Greeting: View {
  @Environment(Store.self) private var store
  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      Image("Jeff").resizable().scaledToFit().frame(width: 44, height: 44).clipShape(Circle())
      VStack(alignment: .leading, spacing: 4) {
        Text(line).font(T.title()).foregroundStyle(T.ink)
        if let e = store.error { Text(e).font(T.meta).foregroundStyle(T.red) }
        else if !store.online { Text("Verbinde …").font(T.meta).foregroundStyle(T.ink3) }
      }
    }
    .padding(.vertical, 8)
  }
  var line: String {
    switch store.count {
    case 0: "Nichts wartet mehr auf dich."
    case 1: "Ein Ding wartet auf dich."
    default: "\(store.count) Dinge warten auf dich."
    }
  }
}

struct MailRow: View {
  @Environment(Store.self) private var store
  let thread: MailThread
  var body: some View {
    let area = store.area(thread.area)
    VStack(alignment: .leading, spacing: 3) {
      HStack {
        Text(thread.last_from).font(T.rowTitle).foregroundStyle(T.ink).lineLimit(1)
        Spacer()
        Text(shortTime(thread.date)).font(T.micro).foregroundStyle(T.ink3)
      }
      Text(thread.subject.isEmpty ? "(ohne Betreff)" : thread.subject).font(T.meta).foregroundStyle(T.ink).lineLimit(1)
      HStack(spacing: 6) {
        if let area { Swatch(color: areaColor(area, in: store.config?.areas ?? [])); Text(area.label) }
        Text("Gmail")
      }
      .font(T.meta).foregroundStyle(T.ink2)
    }
    .padding(.vertical, 2)
  }
}
