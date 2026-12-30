// How a composer and a transcript use ChatKeep (Core/PadState.swift): on the iPad only, on the iPhone each modifier is
// the view itself.
import SwiftUI

extension View {
  /// The composer's words and files outlive its view.
  func keepsDraft(_ place: String, text: Binding<String>, files: Binding<[Upload]>?) -> some View {
    modifier(KeepsDraft(place: place, text: text, files: files))
  }
  /// Cmd-Return sends (iPad), only from the composer in front.
  func sendKey(_ place: String, _ on: Bool, _ send: @escaping () -> Void) -> some View { modifier(SendKey(place: place, on: on, send: send)) }
  /// The transcript stays at the row Alex reads when its width or the window's layout changes.
  func keepsPlace(_ chat: String?, rows: Int, proxy: ScrollViewProxy) -> some View {
    modifier(KeepsPlace(chat: chat, rows: rows, proxy: proxy))
  }
  /// One turn of such a transcript.
  @ViewBuilder func placeRow(_ id: String) -> some View {
    if ChatKeep.on { modifier(PlaceRow(id: id)) } else { self }
  }
}

private struct SendKey: ViewModifier {
  let place: String
  let on: Bool
  let send: () -> Void
  func body(content: Content) -> some View {
    if ChatKeep.on { content.onChange(of: ChatKeep.shared.sendTick.n) { if on, ChatKeep.shared.front == place { send() } } } else { content }
  }
}

private struct KeepsDraft: ViewModifier {
  let place: String
  @Binding var text: String
  let files: Binding<[Upload]>?
  func body(content: Content) -> some View {
    if ChatKeep.on {
      content
        .onAppear {
          ChatKeep.shared.up(place)
          guard text.isEmpty, files?.wrappedValue.isEmpty ?? true, let d = ChatKeep.shared.drafts[place] else { return }
          text = d.text
          files?.wrappedValue = d.files
        }
        .onDisappear { ChatKeep.shared.down(place) }
        .onChange(of: text) { save() }
        .onChange(of: files?.wrappedValue ?? []) { save() }
        // A new conversation got its session: what stands in the field goes with it.
        .onChange(of: place) { was, _ in
          ChatKeep.shared.down(was); ChatKeep.shared.up(place)
          ChatKeep.shared.draft(was, "", [])
          save()
        }
    } else { content }
  }
  private func save() { ChatKeep.shared.draft(place, text, files?.wrappedValue ?? []) }
}

/// One transcript on screen: which row stands at its top.
@MainActor final class PlaceKeeper {
  var chat: String?
  /// The width the noted rows belong to, and the page's last one (they differ while it settles).
  var width: CGFloat = 0
  var latest: CGFloat = 0
  var target: ChatKeep.Spot?
  weak var follower: ChatFollower?
  func at(_ row: String, _ step: Int, width w: CGFloat) {
    // Another width: these rows are only being laid out anew, Alex has not moved.
    // At the end there is no place to keep (Core/ChatFollow.swift).
    guard let chat, target == nil, follower?.follows == false, abs(w - width) < 1 else { return }
    ChatKeep.shared.spots[chat] = ChatKeep.Spot(row: row, step: step)
  }
}

private extension EnvironmentValues { @Entry var placeKeeper: PlaceKeeper? = nil }

private struct PlaceRow: ViewModifier {
  let id: String
  @Environment(\.placeKeeper) private var keeper
  /// A turn can be many screens high: the place is one of its 24 parts.
  static let steps = 24
  private struct Top: Equatable { let step: Int, width: CGFloat }
  func body(content: Content) -> some View {
    content
      .background { VStack(spacing: 0) { ForEach(0..<Self.steps, id: \.self) { Color.clear.id("\(id)|\($0)") } }.accessibilityHidden(true) }
      .onGeometryChange(for: Top?.self) { g in
        guard let b = g.bounds(of: .scrollView), g.size.height > 0, b.minY >= -T.gapCard, b.minY < g.size.height else { return nil }
        return Top(step: min(Self.steps - 1, max(0, Int(b.minY / g.size.height * CGFloat(Self.steps)))), width: b.width)
      } action: { t in if let t { keeper?.at(id, t.step, width: t.width) } }
  }
}

private struct KeepsPlace: ViewModifier {
  let chat: String?
  let rows: Int
  let proxy: ScrollViewProxy
  @State private var keeper = PlaceKeeper()
  @State private var move: Task<Void, Never>?
  @Environment(\.chatFollower) private var follower

  func body(content: Content) -> some View {
    if ChatKeep.on {
      content
        .environment(\.placeKeeper, keeper)
        .onAppear { keeper.chat = chat; keeper.follower = follower; if ChatKeep.shared.returns(chat) { keeper.target = chat.flatMap { ChatKeep.shared.spots[$0] } } }
        .onChange(of: chat) { keeper.chat = chat; keeper.target = nil }
        .onChange(of: rows, initial: true) { if rows > 0, let t = keeper.target { go(t) } }
        .onScrollGeometryChange(for: CGFloat.self) { $0.containerSize.width } action: { _, now in
          keeper.latest = now
          guard abs(now - keeper.width) >= 1 else { return }
          let first = keeper.width == 0
          if !first, follower?.follows == false, let t = keeper.target ?? chat.flatMap({ ChatKeep.shared.spots[$0] }) { keeper.target = t; go(t) }
          else { keeper.width = now }
        }
        // His finger ends it.
        .onScrollPhaseChange { _, p in if p == .interacting, keeper.target != nil { move?.cancel(); done() } }
    } else { content }
  }

  /// First the row (an older one is drawn only then), then its part; again once it is there.
  private func go(_ t: ChatKeep.Spot) {
    move?.cancel()
    move = Task {
      for ms in [0, 80, 250] {
        try? await Task.sleep(for: .milliseconds(ms))
        if Task.isCancelled { return }
        follower?.older?(t.row, false)
        proxy.scrollTo(t.row, anchor: .top)
        proxy.scrollTo("\(t.row)|\(t.step)", anchor: .top)
      }
      try? await Task.sleep(for: .milliseconds(120))
      if Task.isCancelled { return }
      done()
    }
  }
  private func done() { keeper.target = nil; keeper.width = keeper.latest; follower?.returned() }
}
