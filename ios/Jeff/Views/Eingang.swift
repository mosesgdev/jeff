// The Eingang on the phone: who is waiting on Alex. "Braucht dich" (sessions) first, then mail from people.
import SwiftUI

struct EingangView: View {
  @Environment(Store.self) private var store
  @State private var path = NavigationPath()

  var body: some View {
    NavigationStack(path: $path) {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 16) {
          Greeting()
          let items = store.eingang
          if !items.isEmpty {
            VStack(spacing: 0) {
              ForEach(Array(items.enumerated()), id: \.element.id) { i, it in
                Button { open(it) } label: { EinRow(item: it) }.buttonStyle(.plain)
                if i < items.count - 1 { Divider().padding(.leading, 56) }
              }
            }
            .background(T.stage, in: RoundedRectangle(cornerRadius: 16))
          }
          if store.quiet > 0 {
            NavigationLink(value: MailFolderLink()) {
              HStack(spacing: 6) {
                Image(systemName: "tray").font(.system(size: 12))
                Text(store.quiet == 1 ? "Eine weitere ohne Handlungsbedarf" : "\(store.quiet) weitere ohne Handlungsbedarf")
                Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold))
              }
              .font(T.meta).foregroundStyle(T.ink2).padding(.leading, 4)
            }
            .buttonStyle(.plain)
          }
        }
        .padding(.horizontal, 16).padding(.bottom, 100)
      }
      .background(T.ground)
      .navigationTitle("Eingang")
      .navigationDestination(for: String.self) { SessionView(id: $0) }
      .navigationDestination(for: MailThread.self) { MailThreadView(thread: $0) }
      .navigationDestination(for: BuzzView.Pick.self) { ChannelView(pick: $0) }
      .navigationDestination(for: BuzzView.ThreadPick.self) { ThreadView(pick: $0) }
      .navigationDestination(for: MailFolderLink.self) { _ in MailView(embedded: true) }
      .refreshable { await store.refresh() }
    }
  }

  struct MailFolderLink: Hashable {}

  private func open(_ it: EinItem) {
    if let s = it.inSession { path.append(s); return }
    switch it.open {
    case .session(let id): path.append(id)
    case .mail(let box, let thread):
      if let t = store.mail.first(where: { $0.box == box && $0.id == thread }) { path.append(t) }
      else {
        Task {
          if let d = try? await API.get("/api/mail/\(API.esc(box))/thread/\(API.esc(thread))", as: MailThreadDetail.self) { path.append(d.thread) }
        }
      }
    case .buzz(let c, let ch, let root):
      let chan = BuzzCommunity.Channel(id: ch, name: it.title, dm: false, picture: nil, unread: nil, lastAt: nil)
      if let root {
        Task {
          if let d = try? await API.get("/api/buzz/\(API.esc(c))/thread/\(API.esc(root))", as: BuzzThreadDetail.self), let r = d.messages.first {
            path.append(BuzzView.ThreadPick(community: c, channel: ch, root: r))
          } else { path.append(BuzzView.Pick(community: c, channel: chan)) }
        }
      } else { path.append(BuzzView.Pick(community: c, channel: chan)) }
    case .none: break
    }
  }
}

/// One Eingang item: where it comes from, what it is, the newest words, and how old it is.
struct EinRow: View {
  @Environment(Store.self) private var store
  let item: EinItem
  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      SourceMark(logo: item.logo).padding(.top, 1)
      VStack(alignment: .leading, spacing: 3) {
        HStack(alignment: .firstTextBaseline) {
          Text(item.title).font(T.rowTitle).foregroundStyle(T.ink).lineLimit(2)
          Spacer(minLength: 6)
          Text(shortTime(Date(timeIntervalSince1970: item.since / 1000))).font(T.micro).foregroundStyle(T.ink3)
        }
        if item.inSession != nil {
          Text("Braucht dich in der Session").font(T.meta).foregroundStyle(T.blue)
        } else if !item.preview.isEmpty {
          Text(oneLine(item.preview, 200)).font(T.meta).foregroundStyle(T.ink2).lineLimit(2)
        }
        if let area = store.area(item.area) {
          HStack(spacing: 5) { Swatch(color: areaColor(area, in: store.config?.areas ?? [])); Text(area.label) }
            .font(.system(size: 12)).foregroundStyle(T.ink3).padding(.top, 1)
        }
      }
    }
    .padding(.horizontal, 12).padding(.vertical, 11)
    .contentShape(Rectangle())
  }
}

/// The source of an item as a small mark: Jeff, T3, Mail, Buzz, WhatsApp.
struct SourceMark: View {
  let logo: String
  var body: some View {
    Group {
      switch logo {
      case "t3": Image(systemName: "chevron.left.forwardslash.chevron.right").font(.system(size: 11, weight: .bold)).foregroundStyle(T.stage).frame(width: 30, height: 30).background(T.ink, in: Circle())
      case "gmail": Image(systemName: "envelope.fill").font(.system(size: 12)).foregroundStyle(T.ink2).frame(width: 30, height: 30).background(T.field, in: Circle())
      case "buzz": Image(systemName: "number").font(.system(size: 13, weight: .semibold)).foregroundStyle(T.ink2).frame(width: 30, height: 30).background(T.field, in: Circle())
      case "wa": Image(systemName: "phone.bubble.fill").font(.system(size: 12)).foregroundStyle(T.ink2).frame(width: 30, height: 30).background(T.field, in: Circle())
      default: Image("JeffMark").resizable().scaledToFit().padding(5).frame(width: 30, height: 30).background(T.field, in: Circle())
      }
    }
    .accessibilityHidden(true)
  }
}

struct Greeting: View {
  @Environment(Store.self) private var store
  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      JeffAvatar(size: 44, mode: store.count > 0 ? .need : .idle).frame(width: 44, height: 44)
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
