// Which Eingang item Alex has in front, and the originals (session, mail, Buzz) opened over it. The iPad's wide layout
// shows both beside the list (Views/PadEingang.swift); the iPhone's layout only uses `path`, so a window that changes
// its layout keeps the place. The rules (DESIGN.md §12 "iPad", tested in JeffTests/EinNavTests.swift):
//
// - While there are items one is chosen: the first, until everything has loaded; then what Alex sees never moves by itself.
// - The chosen one leaves: the next one below, else the one above. Rückgängig chooses it again.
// - The same conversation with a new message is a new item (its id changes): the choice follows it.
// - While an original is open nothing moves, even when its item is gone; the next one is chosen on the way back.
import SwiftUI

@MainActor @Observable final class EinNav {
  private(set) var pick: String?
  /// "N weitere ohne Handlungsbedarf" is chosen instead of an item: Mail stands beside the list.
  private(set) var folder = false
  /// The originals over the card (on the iPhone: over the list).
  var path = NavigationPath()
  /// Counts up when another card comes in front; a new message in the same conversation does not.
  private(set) var page = 0
  /// The chosen item as last seen: it stays under its open original when it is gone from the list.
  private(set) var last: EinItem?

  /// The list the choice was last found in: where "next" is counted from.
  @ObservationIgnored private var order: [String] = []
  /// Alex chose it himself, or everything had loaded when it was chosen for him.
  @ObservationIgnored private var fixed = false
  @ObservationIgnored private var undoing: String?

  func choose(_ it: EinItem, in items: [EinItem]) {
    fixed = true
    undoing = nil
    order = items.map(\.id)
    set(it)
  }
  func chooseFolder() {
    fixed = true
    undoing = nil
    path = NavigationPath()
    if !folder { folder = true; page += 1 }
  }
  /// The original of this item, over its card. An answer that comes after Alex went on to another item is dropped.
  func show<V: Hashable>(_ v: V, of id: String) {
    guard pick == id, !folder else { return }
    path = NavigationPath([v])
  }
  /// The item Rückgängig brings back: it is chosen as soon as it is in the list again.
  func undo(_ id: String?) { undoing = id }

  /// The list changed, or an original was closed. `settled`: everything has loaded and the list is on screen.
  /// Returns the ids when the choice followed its conversation to a new item.
  @discardableResult
  func sync(_ items: [EinItem], settled: Bool = true) -> (from: String, to: String)? {
    defer { if settled, pick != nil { fixed = true } }
    if let u = undoing, let it = items.first(where: { $0.id == u }) { choose(it, in: items); return nil }
    if !fixed, !settled, path.isEmpty, !folder { return take(items.first, items) }
    guard let p = pick else { return path.isEmpty && !folder ? take(items.first, items) : nil }
    if let it = items.first(where: { $0.id == p }) { last = it; order = items.map(\.id); return nil }
    if let s = last?.source, let it = items.first(where: { $0.source == s && !order.contains($0.id) }) {
      pick = it.id; last = it; order = items.map(\.id)
      return (p, it.id)
    }
    guard path.isEmpty, !folder else { return nil }
    let at = order.firstIndex(of: p) ?? 0
    let near = order.dropFirst(at + 1) + order.prefix(at).reversed()
    let next = near.lazy.compactMap { id in items.first { $0.id == id } }.first
    return take(next ?? items.first, items)
  }

  private func take(_ it: EinItem?, _ items: [EinItem]) -> (from: String, to: String)? {
    order = items.map(\.id)
    if let it { set(it) } else { pick = nil; last = nil }
    return nil
  }
  private func set(_ it: EinItem) {
    path = NavigationPath()
    if pick != it.id || folder { page += 1 }
    folder = false
    pick = it.id
    last = it
  }

  /// The window got narrow. `front`: the Eingang is the tab in front; otherwise its original would open unseen.
  func toPhone(front: Bool) {
    if !front { path = NavigationPath() }
    else if folder, path.isEmpty { path.append(EingangView.MailFolderLink()) }
    folder = false
  }
}

extension EinItem {
  /// The conversation behind the item: its id changes with every new message, this does not.
  var source: String {
    switch open {
    case .session(let s): return "ses:\(s)"
    case .mail(let box, let t): return "mail:\(box):\(t)"
    case .buzz(let c, let ch, let root): return id.hasPrefix("remind:") ? id : "buzz:\(c)/\(ch)/\(root ?? "")"
    case .none:
      // wa:<chat>:<time or mention>
      guard id.hasPrefix("wa:"), waSend == nil, let cut = id.lastIndex(of: ":") else { return id }
      return String(id[..<cut])
    }
  }
}
