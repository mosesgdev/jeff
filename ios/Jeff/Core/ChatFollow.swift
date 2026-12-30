// Where a chat stands (Alex, 28 Dec: "der Verlauf springt immer wieder hoch"). One place decides for every chat, Hermes,
// T3, side questions and Buzz; nothing else scrolls a transcript:
//
// - A chat opens at its end and follows it. Whatever changes the page (text grows, steps fold, the history is read
//   again, a picture loads, keyboard, width), it stands at the end again before the frame is drawn.
// - Only Alex stops that: a drag upwards, a tap on the status bar, or a tap that opens something in the text (he wants to
//   read it, not see it leave the page). A change of the layout never does.
// - Who scrolled up keeps his line. Each paragraph tells where it stands in the text (`chatMark`); when the layout moves
//   the first one he sees, the page moves along with it. Where the page gets too short for that, empty room holds it
//   and goes as the text fills it (Alex, 29 Dec: the page went back to its end, and followed on from there).
// - He is back at the end when he scrolls there or sends a message, never because the page got shorter.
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
  var paused = false { didSet { if oldValue, !paused { settle() } } }
  weak var view: UIScrollView? { didSet { if view !== oldValue { watch() } } }
  private var watching: [NSKeyValueObservation] = []
  private var last = Place(content: 0, room: 0, offset: 0)
  private var phase = ScrollPhase.idle
  /// His finger last went towards the end.
  private var down = false
  /// His place is still being looked for (Views/PadKeep.swift).
  private var restoring = false
  /// Empty room above and below the text that keeps his line where it is, on top of the insets the scroll view had. Whoever
  /// sets those anew (SwiftUI does when it lays the page out) takes the room away with them.
  private var spare: (top: CGFloat, bottom: CGFloat) { if let v = view, v.contentInset == given.all { given.room } else { (0, 0) } }
  private var given: (all: UIEdgeInsets, room: (top: CGFloat, bottom: CGFloat)) = (.zero, (0, 0))
  /// The status bar's tap took him to the top of what was drawn: he stays at the top while the rest is drawn above.
  private var top = false
  /// He opened something in the text while the page followed: closed again at the end, it follows on.
  private var peeks = false
  private struct Mark { let owner: UUID; let y: CGFloat }
  private var marks: [String: Mark] = [:]
  /// The marks he sees, the best one first, and how far below the page's top each stands.
  /// `out`: one outside the page, for when all he saw is gone; it comes to the top.
  private var held: [(id: String, y: CGFloat, out: Bool)] = []
  /// Nothing he saw is there any more. Not at once: a text drawn anew takes its marks away before it brings the new ones.
  private var lost = false
  /// The last move of the line he reads within the text.
  private var shift: (by: CGFloat, at: CFTimeInterval) = (0, 0)
  private var own = false
  private var calm: Task<Void, Never>?

  /// His finger moves the page, or its swing does. The scroll view knows it a moment before SwiftUI's phase.
  private var hand: Bool { phase == .interacting || phase == .decelerating || view?.isDragging == true || view?.isDecelerating == true }

  // MARK: What Alex does

  func phase(_ now: ScrollPhase) {
    let his = phase == .interacting || phase == .decelerating, ran = phase == .animating
    phase = now
    guard now == .idle else { top = false; return }
    if ran, !follows, older != nil, let v = view, v.contentOffset.y + insets(v).top < 1 { top = true; fill(all: true) }
    if his, down, !follows, let v = view, gap(v) <= Self.near { follows = true; keepSpot() }
    settle(); rest()
  }
  /// He opened something in the text.
  func reads() {
    guard follows else { return }
    stop()
    peeks = true
    rest()
  }
  /// He sent a message.
  func toEnd() { follows = true; top = false; restoring = false; held = []; room(0, 0); keepSpot(); settle() }
  /// Shown anew where he had scrolled up.
  func returnsUp() { stop(); restoring = true }
  func returned() { restoring = false; if !follows { hold() } }
  private func stop() { follows = false; peeks = false; hold() }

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
  /// Draws older rows (ChatRows below), down to a certain one or all; nil: every row is there.
  var older: ((_ to: String?, _ all: Bool) -> Void)?
  private var asked = false
  /// Two pages above him are always drawn, so his finger never meets the top of what is there.
  private func fill(all: Bool = false) {
    // While the page runs to the top by itself nothing is added: it would never get there.
    guard let v = view, older != nil, !asked, phase != .animating, v.bounds.height > 0, all || v.contentOffset.y < 2 * v.bounds.height else { return }
    asked = true
    // Not in the middle of the layout that told of it.
    DispatchQueue.main.async { [weak self] in self?.asked = false; self?.older?(nil, all); self?.whole() }
  }
  /// The new rows and the page's new height in one frame: SwiftUI hands the height on a moment later, and for that moment
  /// the page stood by rows the scroll view did not know yet.
  private func whole() { view?.window?.layoutIfNeeded() }
  private func moved() {
    guard let v = view else { return }
    defer { fill() }
    let was = last, now = Place(content: v.contentSize.height, room: v.bounds.height - v.adjustedContentInset.bottom + spare.bottom, offset: v.contentOffset.y)
    last = now
    // Its own move says nothing about Alex, nor does another one's.
    if own || paused { return }
    let same = abs(now.content - was.content) < 0.5 && abs(now.room - was.room) < 0.5
    if hand {
      // The layout moved the text under his finger (lazy rows got their real height), or SwiftUI makes up for that
      // itself a moment later, by the same amount: back under his finger.
      if !follows, !same || abs(now.offset - was.offset - shift.by) < 2 && abs(shift.by) > 2 && CACurrentMediaTime() - shift.at < 0.1 { settle(); return }
      // The page moved along with rows drawn above, but the scroll view does not have its new height yet and pulls it back
      // to the old end: not his finger either, and not him arriving there.
      if !follows, was.rest < -Self.near, abs(now.rest) < 1, CACurrentMediaTime() - shift.at < 0.5 { settle(); return }
      if abs(now.offset - was.offset) > 0.5 { down = now.offset > was.offset }
      if now.rest <= Self.near, follows || now.offset > was.offset + 0.5 { if !follows { follows = true; keepSpot() } }
      else if same, now.offset < was.offset - 0.5 { follows = false; peeks = false }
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
  fileprivate func unmark(_ id: String, _ owner: UUID) {
    guard marks[id]?.owner == owner else { return }
    marks[id] = nil
    guard !follows else { return }
    settle()
    if !seesHeld { DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self] in self?.miss() } }
  }
  /// These places leave the text now. SwiftUI says so only after the new layout is on screen; until then the page stood
  /// by a line that was not there any more, one frame a whole page off.
  func gone(_ ids: [String]) {
    guard !ids.isEmpty else { return }
    marks = marks.filter { m in !ids.contains { m.key == $0 || m.key.hasPrefix("\($0)/") } }
    if !follows { miss(); settle() }
  }
  private var seesHeld: Bool { held.contains { !$0.out && marks[$0.id] != nil } }
  private func miss() { if !follows, !lost, !held.isEmpty, !seesHeld { lost = true; settle() } }

  /// The page as it has to stand now: at the end, or with his line where it was.
  func settle() {
    guard let v = view, !paused, !(follows && hand), v.bounds.height > 0 else { return }
    let edge = insets(v), high = -edge.top, end = max(high, v.contentSize.height + edge.bottom - v.bounds.height)
    var y = v.contentOffset.y, more: (top: CGFloat, bottom: CGFloat) = (0, 0)
    if follows {
      // Room he came to the end with fills up first.
      more.bottom = min(spare.bottom, max(0, y - end))
      if more.bottom < 0.5 { more.bottom = 0; y = end }
    } else if top { y = high
    } else if let n = held.firstIndex(where: { marks[$0.id] != nil && (lost || !$0.out) }), let m = marks[held[n].id] {
      y = m.y - (held[n].out ? edge.top + T.s2 : held[n].y)
      more = (max(0, high - y), max(0, y - end))
    } else { more = (max(0, high - y), max(0, y - end)) }
    // Its size is about to change under his finger: the room waits for the finger.
    if !hand || more.top > spare.top || more.bottom > spare.bottom { room(more.top, more.bottom) }
    guard abs(y - v.contentOffset.y) > 0.5 else { return }
    own = true
    defer { own = false }
    // Not `contentOffset` under his finger: that would end its swing.
    if hand { v.bounds.origin.y = y } else { v.contentOffset.y = y }
  }
  /// The scroll view's own insets, without the room.
  private func insets(_ v: UIScrollView) -> (top: CGFloat, bottom: CGFloat) { (v.adjustedContentInset.top - spare.top, v.adjustedContentInset.bottom - spare.bottom) }
  /// How far the text's end is under the page (below 0: room shows).
  private func gap(_ v: UIScrollView) -> CGFloat { v.contentSize.height + insets(v).bottom - v.bounds.height - v.contentOffset.y }
  private func room(_ top: CGFloat, _ bottom: CGFloat) {
    guard let v = view, abs(top - spare.top) > 0.5 || abs(bottom - spare.bottom) > 0.5 else { return }
    let was = own
    own = true
    defer { own = was }
    var all = v.contentInset
    all.top += top - spare.top; all.bottom += bottom - spare.bottom
    given = (all, (top, bottom))
    v.contentInset = all
  }

  private func hold() {
    guard let v = view, !paused else { return }
    lost = false
    let edge = insets(v), from = v.contentOffset.y + edge.top, to = v.contentOffset.y + v.bounds.height - edge.bottom
    // Those that begin on the page, from the top; the one that began above it and goes on; then the nearest ones outside.
    let all = marks.sorted { $0.value.y < $1.value.y }
    let on = all.filter { $0.value.y >= from && $0.value.y < to }, above = all.filter { $0.value.y < from }.suffix(3).reversed(), below = all.filter { $0.value.y >= to }.prefix(2)
    held = (on + above.prefix(1)).map { ($0.key, $0.value.y - v.contentOffset.y, false) } + (Array(below) + above.dropFirst()).map { ($0.key, 0, true) }
  }
  /// Once nothing moves any more: his line anew (another one, if the old one folded away), and whether he stands at the end.
  private func rest() {
    guard !follows else { return }
    calm?.cancel()
    calm = Task { [weak self] in
      try? await Task.sleep(for: .milliseconds(400))
      guard !Task.isCancelled, let self, !self.follows, self.phase == .idle, !self.paused, !self.restoring, let v = self.view else { return }
      self.top = false
      if self.peeks, self.gap(v) <= Self.near { self.toEnd() } else { self.hold() }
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
  /// On a chat's scroll view. `sent`: his own messages; a new one at the end brings him there, one that goes does not.
  func chatFollows(_ chat: String? = nil, sent: [String], paused: Bool = false) -> some View {
    modifier(ChatFollows(chat: chat, sent: sent, paused: paused))
  }
  /// On the scroll view's content.
  func chatText() -> some View { coordinateSpace(.named(ChatMark.space)).background(alignment: .top) { ScrollFinder().frame(width: 0, height: 0) } }
  /// One paragraph, bubble or step: a place he can be at. `id` stays the same when the text around it is laid out anew.
  func chatMark(_ id: String) -> some View { modifier(ChatMark(id: id)) }
}

/// A chat's rows, from the last ones up; older ones are drawn as he comes near them and then stay. Not a lazy stack: that
/// one only guesses the height of what it does not draw, and guesses anew with every move (by thousands of points), so no
/// line could be held in it, and the first scroll to the end landed where nothing was drawn. A row that is drawn stays
/// drawn also when the history begins later than before.
struct ChatRows<Row, Content: View>: View {
  let rows: [Row]
  let id: KeyPath<Row, String>
  @ViewBuilder let content: (Int, Row) -> Content
  @State private var drawn: Set<String> = []
  @Environment(\.chatFollower) private var follower
  private struct Numbered: Identifiable { let id: String; let i: Int; let row: Row }
  private struct Now: Equatable { let ids: [String], start: Int }

  var body: some View {
    let ids = rows.map { $0[keyPath: id] }, least = max(0, ids.count - 8)
    let start = min(least, ids.firstIndex { drawn.contains($0) } ?? least)
    ForEach(rows[start...].enumerated().map { Numbered(id: ids[start + $0], i: start + $0, row: $1) }) { content($0.i, $0.row) }
      .onChange(of: Now(ids: ids, start: start), initial: true) { was, now in
        follower?.gone(Array(Set(was.ids).subtracting(now.ids)))
        drawn.formUnion(now.ids[now.start...])
        follower?.older = now.start == 0 ? nil : { to, all in
          let from = all ? 0 : to.flatMap { now.ids.firstIndex(of: $0) }.map { max(0, $0 - 1) } ?? max(0, now.start - 4)
          if from < now.start { drawn.formUnion(now.ids[from..<now.start]) }
        }
      }
  }
}

private struct ChatFollows: ViewModifier {
  let chat: String?
  let sent: [String]
  let paused: Bool
  @State private var follower = ChatFollower()
  func body(content: Content) -> some View {
    content
      .environment(\.chatFollower, follower)
      .onScrollPhaseChange { _, now in follower.phase(now) }
      .onAppear { follower.chat = chat; if ChatKeep.shared.returns(chat) { follower.returnsUp() } }
      .onChange(of: chat) { was, _ in follower.chat = chat; if was != nil { follower.toEnd() } }
      .onChange(of: sent) { was, now in if let l = now.last, !was.contains(l) { follower.toEnd() } }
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
