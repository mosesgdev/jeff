// Buzz, read on the phone: communities, channels, the last messages. Jeff never posts here on its own;
// a composer that sends as Alex (with the channel named and the 8 s hold) comes in a later step.
import SwiftUI

struct BuzzView: View {
  @State private var communities: [BuzzCommunity] = []
  @State private var error: String?
  var body: some View {
    NavigationStack {
      List {
        if let error { Text(error).font(T.meta).foregroundStyle(T.red) }
        ForEach(communities) { c in
          Section(c.label) {
            ForEach(c.channels.sorted { ($0.lastAt ?? 0) > ($1.lastAt ?? 0) }) { ch in
              NavigationLink(value: Pick(community: c.community, channel: ch)) {
                HStack {
                  Image(systemName: ch.dm ? "person.2" : "number").foregroundStyle(T.ink3).frame(width: 20)
                  Text(ch.name.replacingOccurrences(of: "!", with: "")).font(T.ui).foregroundStyle(T.ink).lineLimit(1)
                  Spacer()
                  if let at = ch.lastAt { Text(shortTime(Date(timeIntervalSince1970: at))).font(T.micro).foregroundStyle(T.ink3) }
                }
              }
            }
          }
        }
      }
      .scrollContentBackground(.hidden)
      .background(T.ground)
      .navigationTitle("Buzz")
      .navigationDestination(for: Pick.self) { ChannelView(pick: $0) }
      .task { await load() }
      .refreshable { await load() }
    }
  }
  struct Pick: Hashable { let community: String; let channel: BuzzCommunity.Channel }
  private func load() async {
    do { communities = try await API.get("/api/buzz/channels"); error = nil } catch { self.error = error.localizedDescription }
  }
}

struct ChannelView: View {
  let pick: BuzzView.Pick
  @State private var messages: [BuzzMessage] = []
  @State private var people: [String: BuzzPerson] = [:]
  @State private var error: String?

  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 16) {
          if let error { Text(error).font(T.meta).foregroundStyle(T.red) }
          ForEach(messages) { m in
            VStack(alignment: .leading, spacing: 4) {
              HStack {
                Text(people[m.pubkey]?.name ?? String(m.pubkey.prefix(8))).font(T.rowTitle).foregroundStyle(T.ink)
                Spacer()
                Text(shortTime(m.date)).font(T.micro).foregroundStyle(T.ink3)
              }
              Text(LocalizedStringKey(m.text)).font(T.body).foregroundStyle(T.ink).textSelection(.enabled)
            }
            .id(m.id)
          }
        }
        .padding(16)
      }
      .background(T.ground)
      .navigationTitle(pick.channel.name.replacingOccurrences(of: "!", with: ""))
      .navigationBarTitleDisplayMode(.inline)
      .task {
        do {
          let base = "/api/buzz/\(API.esc(pick.community))"
          async let d = API.get("\(base)/channel/\(API.esc(pick.channel.id))", as: BuzzChannelDetail.self)
          async let p = API.get("\(base)/people", as: [String: BuzzPerson].self)
          let (dd, pp) = try await (d, p)
          messages = dd.messages.sorted { $0.at < $1.at }
          people = pp
          if let last = messages.last { proxy.scrollTo(last.id, anchor: .bottom) }
        } catch { self.error = error.localizedDescription }
      }
    }
  }
}
