// Mail on the phone: the threads that need Alex, and one thread to read. Writing comes later
// (every send needs Alex's own action and the 8 s hold, like on the Mac).
import SwiftUI

struct MailView: View {
  @Environment(Store.self) private var store
  var body: some View {
    NavigationStack {
      List(store.mailWaiting) { t in NavigationLink(value: t) { MailRow(thread: t) } }
        .overlay { if store.mailWaiting.isEmpty { Text("Keine Mail wartet auf dich.").font(T.ui).foregroundStyle(T.ink2) } }
        .scrollContentBackground(.hidden)
        .background(T.ground)
        .navigationTitle("Mail")
        .navigationDestination(for: MailThread.self) { MailThreadView(thread: $0) }
        .refreshable { await store.refresh() }
    }
  }
}

struct MailThreadView: View {
  let thread: MailThread
  @State private var detail: MailThreadDetail?
  @State private var error: String?

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 24) {
        Text(thread.subject).font(T.title()).foregroundStyle(T.ink)
        if let error { Text(error).font(T.meta).foregroundStyle(T.red) }
        ForEach(detail?.messages ?? []) { m in
          VStack(alignment: .leading, spacing: 6) {
            HStack {
              Text(m.from_name ?? m.from_addr ?? "").font(T.rowTitle).foregroundStyle(T.ink)
              Spacer()
              Text(shortTime(m.date)).font(T.micro).foregroundStyle(T.ink3)
            }
            Text(clean(m.body_text ?? "")).font(T.body).foregroundStyle(T.ink).textSelection(.enabled)
          }
        }
      }
      .padding(16)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .background(T.ground)
    .navigationBarTitleDisplayMode(.inline)
    .task {
      do { detail = try await API.get("/api/mail/\(API.esc(thread.box))/thread/\(API.esc(thread.id))") }
      catch { self.error = error.localizedDescription }
    }
  }

  /// Plain text without the quoted history below the first "Von:" / "On … wrote".
  private func clean(_ s: String) -> String {
    var t = s.replacingOccurrences(of: "\r\n", with: "\n")
    for cut in ["\n________________________________", "\nVon: ", "\nAm ", "\nOn "] {
      if let r = t.range(of: cut), t.distance(from: t.startIndex, to: r.lowerBound) > 0 { t = String(t[..<r.lowerBound]) }
    }
    return t.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\n\n\n+", with: "\n\n", options: .regularExpression)
  }
}
