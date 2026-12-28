// Where a chat stands (Alex, 28 Dec: "der Verlauf springt immer wieder hoch"). One place decides for every chat, Hermes,
// T3, side questions and Buzz; nothing else scrolls a transcript:
//
// - A chat opens at its end and follows it. Whatever changes the page (text grows, steps fold, the history is read
//   again, a picture loads, keyboard, width), it stands at the end again before the frame is drawn.
// - Only Alex stops that: a drag upwards, a tap on the status bar, or a tap that opens something in the text (he wants to
//   read it, not see it leave the page). A change of the layout never does.
// - Who scrolled up keeps his line. Each paragraph tells where it stands in the text (`chatMark`); when the layout moves
//   the first one he sees, the page moves along with it.
// - He is back at the end when he scrolls there or sends a message.
//
// The scroll view itself is watched and moved: `scrollTo` lands on a lazy stack's estimate, an animated one is overtaken
// by the next piece of text, and SwiftUI tells of a new size before the scroll view has it.
import SwiftUI
import UIKit

@MainActor final class ChatFollower {
  /// The end counts as reached this close to it.
  static let near: CGFloat = 16

  private(set) var follows = true
  /// The chat's place outlives its views on the iPad (Core/PadState.swift).
  var chat: String?
  /// Something else moves the page for a moment (Buzz lifts the chosen message over its sheet).
  var paused = false { didSet { if was(oldValue) { settle() } } }
  weak var view: UIScrollView? { didSet { if view !== oldValue { watch() } } }
  private var watching: [NSKeyValueObservation] = []
  private var last = Place(content: 0, room: 0, offset: 0)
  private var phase = ScrollPhase.idle
  /// His place is still being looked for (Views/PadKeep.swift).
  private var restoring = false
  private struct Mark { let owner: UUID; let y: CGFloat }
  private var marks: [String: Mark] = [:]
  /// The marks he sees, the best one first, and how far below the page's top each stands.
  private var held: [(id: String, y: CGFloat)] = []
  /// The last move of the line he reads within the text.
  private var shift: (by: CGFloat, at: CFTimeInterval) = (0, 0)
  private var own = false
  private var calm: Task<Void, Never>?

  private func was(_ old: Bool) -> Bool { old && !paused }
  /// His finger moves the page, or its swing does. The scroll view knows it a moment before SwiftUI's phase.
  private var hand: Bool { phase == .interacting || phase == .decelerating || view?.isDragging == true || view?.isDecelerating == true }

  // MARK: What Alex does

  func phase(_ now: ScrollPhase) {
    phase = now
    if now == .idle { settle(); rest() }
  }
  /// He opened something in the text.
  func reads() {
    guard follows else { return }
    stop()
    rest()
  }
  /// He sent a message.
  func toEnd() { follows = true; restoring = false; held = []; keepSpot(); settle() }
  /// Shown anew where he had scrolled up.
  func returnsUp() { stop(); restoring = true }
  func returned() { restoring = false; if !follows { hold() } }
  private func stop() { follows = false; hold() }

  // MARK: What the page does

  private struct Place {
    var content, room, offset: CGFloat
    var rest: CGFloat { content - room - offset }
  }
  private func watch() {
    watching = []
    guard let v = view else { return }
    let look: @Sendable (UIScrollView) -> Void = { [weak self] _ in MainActor.assumeIsolated { self?.moved() } }
    watching = [v.observe(\.contentSize) { v, _ in look(v) }, v.observe(\.contentOffset) { v, _ in look(v) }, v.observe(\.bounds) { v, _ in look(v) }, v.observe(\.contentInset) { v, _ in look(v) }]
    settle()
  }
  private func moved() {
    guard let v = view else { return }
    let was = last, now = Place(content: v.contentSize.height, room: v.bounds.height - v.adjustedContentInset.bottom, offset: v.contentOffset.y)
    last = now
    // Its own move says nothing about Alex.
    if own { return }
    let same = abs(now.content - was.content) < 0.5 && abs(now.room - was.room) < 0.5
    if hand {
      // The layout moved the text under his finger (lazy rows got their real height), or SwiftUI makes up for that
      // itself a moment later, by the same amount: back under his finger.
      if !follows, !same || abs(now.offset - was.offset - shift.by) < 2 && abs(shift.by) > 2 && CACurrentMediaTime() - shift.at < 0.1 { settle(); return }
      if now.rest <= Self.near { if !follows { follows = true; keepSpot() } }
      else if same, now.offset < was.offset - 0.5 { follows = false }
      if !follows { hold() }
    } else if phase == .animating, same {
      // Nothing here animates: this is the status bar's tap or VoiceOver.
      if follows, now.offset < was.offset, now.rest > now.room / 2 { follows = false }
      if !follows { hold() }
    } else {
      settle(); rest()
    }
  }
  func mark(_ id: String, _ owner: UUID, _ y: CGFloat) {
    if let h = held.first, h.id == id, let was = marks[id]?.y, abs(y - was) > 2 { shift = (y - was, CACurrentMediaTime()) }
    marks[id] = Mark(owner: owner, y: y)
    if !follows { settle(); if !hand { rest() } }
  }
  fileprivate func unmark(_ id: String, _ owner: UUID) { if marks[id]?.owner == owner { marks[id] = nil } }

  /// The page as it has to stand now: at the end, or with his line where it was.
  func settle() {
    guard let v = view, !paused, !(follows && hand), v.bounds.height > 0 else { return }
    let top = -v.adjustedContentInset.top, end = max(top, v.contentSize.height + v.adjustedContentInset.bottom - v.bounds.height)
    var y = v.contentOffset.y
    if follows { y = end }
    else if let h = held.first(where: { marks[$0.id] != nil }), let m = marks[h.id] { y = min(end, max(top, m.y - h.y)) }
    guard abs(y - v.contentOffset.y) > 0.5 else { return }
    own = true
    defer { own = false }
    // Not `contentOffset` under his finger: that would end its swing.
    if hand { v.bounds.origin.y = y } else { v.contentOffset.y = y }
  }

  private func hold() {
    guard let v = view, !paused else { return }
    let from = v.contentOffset.y + v.adjustedContentInset.top, to = v.contentOffset.y + v.bounds.height - v.adjustedContentInset.bottom
    // Those that begin on the page, from the top; then the nearest above it.
    let seen = marks.filter { $0.value.y < to }.sorted { $0.value.y < $1.value.y }
    let on = seen.filter { $0.value.y >= from }, above = seen.filter { $0.value.y < from }.suffix(3).reversed()
    held = (on + above).map { ($0.key, $0.value.y - v.contentOffset.y) }
  }
  /// Once nothing moves any more: his line anew (another one, if the old one folded away), and whether he stands at the end.
  private func rest() {
    guard !follows else { return }
    calm?.cancel()
    calm = Task { [weak self] in
      try? await Task.sleep(for: .milliseconds(400))
      guard !Task.isCancelled, let self, !self.follows, self.phase == .idle, !self.paused, !self.restoring, let v = self.view else { return }
      if v.contentSize.height + v.adjustedContentInset.bottom - v.bounds.height - v.contentOffset.y <= Self.near { self.toEnd() } else { self.hold() }
    }
  }
  private func keepSpot() { if let chat { ChatKeep.shared.spots[chat] = nil } }
}

extension EnvironmentValues {
  @Entry var chatFollower: ChatFollower? = nil
  /// What the marks inside a text are named after.
  @Entry var chatMarkBase: String? = nil
}

extension View {
  /// On a chat's scroll view. `sent`: his newest own message; another one brings him to the end.
  func chatFollows(_ chat: String? = nil, sent: String?, paused: Bool = false) -> some View {
    modifier(ChatFollows(chat: chat, sent: sent, paused: paused))
  }
  /// On the scroll view's content.
  func chatText() -> some View { coordinateSpace(.named(ChatMark.space)).background(alignment: .top) { ScrollFinder().frame(width: 0, height: 0) } }
  /// One paragraph, bubble or step: a place he can be at. `id` stays the same when the text around it is laid out anew.
  func chatMark(_ id: String) -> some View { modifier(ChatMark(id: id)) }
}

private struct ChatFollows: ViewModifier {
  let chat: String?
  let sent: String?
  let paused: Bool
  @State private var follower = ChatFollower()
  func body(content: Content) -> some View {
    content
      .environment(\.chatFollower, follower)
      .onScrollPhaseChange { _, now in follower.phase(now) }
      .onAppear { follower.chat = chat; if ChatKeep.shared.returns(chat) { follower.returnsUp() } }
      .onChange(of: chat) { was, _ in follower.chat = chat; if was != nil { follower.toEnd() } }
      .onChange(of: sent) { if sent != nil { follower.toEnd() } }
      .onChange(of: paused, initial: true) { follower.paused = paused }
  }
}

private struct ChatMark: ViewModifier {
  static let space = "chat.text"
  let id: String
  @Environment(\.chatFollower) private var follower
  @State private var owner = UUID()
  func body(content: Content) -> some View {
    content
      .onGeometryChange(for: CGFloat.self) { $0.frame(in: .named(Self.space)).minY } action: { y in follower?.mark(id, owner, y) }
      .onDisappear { follower?.unmark(id, owner) }
  }
}

/// Hands the scroll view around it to the follower.
private struct ScrollFinder: UIViewRepresentable {
  @Environment(\.chatFollower) private var follower
  final class Finder: UIView {
    weak var follower: ChatFollower?
    override func didMoveToWindow() {
      super.didMoveToWindow()
      var v = superview
      while let x = v, !(x is UIScrollView) { v = x.superview }
      guard window != nil, let s = v as? UIScrollView else { return }
      follower?.view = s
    }
  }
  func makeUIView(context: Context) -> Finder { let f = Finder(); f.isUserInteractionEnabled = false; f.follower = follower; return f }
  func updateUIView(_ f: Finder, context: Context) { f.follower = follower }
}

/// A paragraph of a text, named after the text (`chatMarkBase`); outside a chat it is the view itself.
struct TextMark: ViewModifier {
  let n: Int
  @Environment(\.chatMarkBase) private var base
  func body(content: Content) -> some View { if let base { content.chatMark("\(base)/\(n)") } else { content } }
}
