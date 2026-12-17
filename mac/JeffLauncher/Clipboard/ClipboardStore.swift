// The clipboard history, kept on this Mac only: SQLite rows plus image blobs as PNG files, under
// ~/Library/Application Support/dev.mosesgdev.jeff.mac/. Pinned entries stay; the newest `limit` unpinned ones are
// kept. Foundation + SQLite3 only, so ClipboardStoreTests run it as shipped.
//
// The shape follows Tinycast's ClipboardStore (https://github.com/abue-ammar/tinycast,
// Tinycast/Features/Clipboard/Model/ClipboardStore.swift, AGPL-3.0, see mac/NOTICE.md): rows in SQLite, images as
// loose files, a copy already in the history moves to the top instead of adding a row. Written anew, much smaller
// (no FTS index, no sync, no OCR).
import CryptoKit
import Foundation
import SQLite3

struct ClipItem: Identifiable, Equatable, Sendable {
  enum Kind: String, Sendable { case text, image, file, color }
  let id: Int64
  let kind: Kind
  /// text: the text; file: the absolute paths, one per line; color: "#rrggbb"; image: "" (or a label).
  let text: String
  /// image: the PNG file's name in the store's images folder.
  let image: String?
  /// The app it was copied from (its name).
  let app: String?
  let created: Date
  var pinned: Bool

  var files: [String] { kind == .file ? text.split(separator: "\n").map(String.init) : [] }
  /// A colour typed or copied as text ("#3b82f6", "rgb(…)") shows a swatch too.
  var color: ColorValue? { kind == .color || kind == .text ? ColorValue(text) : nil }
}

/// What one copy holds, read from a pasteboard (ClipboardCapture) or made in a test.
struct ClipCapture: Equatable, Sendable {
  var kind: ClipItem.Kind
  var text: String
  var png: Data? = nil
  var app: String? = nil

  /// What makes two copies the same entry.
  var hash: String {
    var h = SHA256()
    h.update(data: Data(kind.rawValue.utf8))
    h.update(data: Data(text.utf8))
    if let png { h.update(data: png) }
    return h.finalize().map { String(format: "%02x", $0) }.joined()
  }
}

final class ClipboardStore {
  let dir: URL
  private var db: OpaquePointer?
  let limit: Int

  static var defaultDir: URL {
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("dev.mosesgdev.jeff.mac", isDirectory: true)
  }

  init(dir: URL = ClipboardStore.defaultDir, limit: Int = 1000) {
    self.dir = dir
    self.limit = limit
    try? FileManager.default.createDirectory(at: imagesDir, withIntermediateDirectories: true)
    open()
  }

  deinit { sqlite3_close(db) }

  var imagesDir: URL { dir.appendingPathComponent("images", isDirectory: true) }
  func imageURL(_ item: ClipItem) -> URL? { item.image.map { imagesDir.appendingPathComponent($0) } }

  private func open() {
    let path = dir.appendingPathComponent("clipboard.sqlite3").path
    if sqlite3_open(path, &db) != SQLITE_OK || !exec(Self.schema) {
      // A history is captured, not authored: a file that cannot be opened is started anew.
      sqlite3_close(db)
      try? FileManager.default.removeItem(atPath: path)
      sqlite3_open(path, &db)
      exec(Self.schema)
    }
    sqlite3_busy_timeout(db, 2000)
  }

  private static let schema = """
    CREATE TABLE IF NOT EXISTS items(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      text TEXT NOT NULL DEFAULT '',
      image TEXT,
      hash TEXT NOT NULL UNIQUE,
      app TEXT,
      created REAL NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS items_created ON items(created);
    """

  @discardableResult
  private func exec(_ sql: String) -> Bool { sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK }

  private func prepare(_ sql: String, _ bind: [Any?] = []) -> OpaquePointer? {
    var st: OpaquePointer?
    guard sqlite3_prepare_v2(db, sql, -1, &st, nil) == SQLITE_OK else { return nil }
    let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
    for (i, v) in bind.enumerated() {
      let k = Int32(i + 1)
      switch v {
      case let s as String: sqlite3_bind_text(st, k, s, -1, transient)
      case let d as Double: sqlite3_bind_double(st, k, d)
      case let n as Int64: sqlite3_bind_int64(st, k, n)
      case let n as Int: sqlite3_bind_int64(st, k, Int64(n))
      default: sqlite3_bind_null(st, k)
      }
    }
    return st
  }

  @discardableResult
  private func run(_ sql: String, _ bind: [Any?] = []) -> Bool {
    guard let st = prepare(sql, bind) else { return false }
    defer { sqlite3_finalize(st) }
    return sqlite3_step(st) == SQLITE_DONE
  }

  /// Records a copy. One already in the history moves to the top (pin kept) instead of adding a row.
  @discardableResult
  func add(_ c: ClipCapture, at date: Date = .now) -> ClipItem? {
    guard !(c.kind != .image && c.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty), c.kind != .image || c.png != nil else { return nil }
    let hash = c.hash
    if let existing = item(hash: hash) {
      run("UPDATE items SET created = ?, app = COALESCE(?, app) WHERE id = ?", [date.timeIntervalSince1970, c.app, existing.id])
      return item(id: existing.id)
    }
    var image: String?
    if c.kind == .image, let png = c.png {
      image = "\(hash.prefix(24)).png"
      try? png.write(to: imagesDir.appendingPathComponent(image!), options: .atomic)
    }
    guard run("INSERT INTO items(kind, text, image, hash, app, created) VALUES(?, ?, ?, ?, ?, ?)",
              [c.kind.rawValue, c.text, image, hash, c.app, date.timeIntervalSince1970]) else { return nil }
    let id = sqlite3_last_insert_rowid(db)
    prune()
    return item(id: id)
  }

  /// Pinned first (in the order they were pinned... by time), then newest first. `query` matches the text and
  /// the app, case and accents ignored, every word.
  func items(query: String = "", limit: Int = 200) -> [ClipItem] {
    guard let st = prepare("SELECT id, kind, text, image, app, created, pinned FROM items ORDER BY pinned DESC, created DESC, id DESC") else { return [] }
    defer { sqlite3_finalize(st) }
    var out: [ClipItem] = []
    let words = Match.fold(query).split(whereSeparator: \.isWhitespace).map(String.init)
    while sqlite3_step(st) == SQLITE_ROW {
      let it = row(st)
      if !words.isEmpty {
        let hay = Match.fold(it.text + " " + (it.app ?? "") + (it.kind == .image ? " bild image" : ""))
        guard words.allSatisfy({ hay.contains($0) }) else { continue }
      }
      out.append(it)
      if out.count >= limit { break }
    }
    return out
  }

  func item(id: Int64) -> ClipItem? {
    guard let st = prepare("SELECT id, kind, text, image, app, created, pinned FROM items WHERE id = ?", [id]) else { return nil }
    defer { sqlite3_finalize(st) }
    return sqlite3_step(st) == SQLITE_ROW ? row(st) : nil
  }

  private func item(hash: String) -> ClipItem? {
    guard let st = prepare("SELECT id, kind, text, image, app, created, pinned FROM items WHERE hash = ?", [hash]) else { return nil }
    defer { sqlite3_finalize(st) }
    return sqlite3_step(st) == SQLITE_ROW ? row(st) : nil
  }

  private func row(_ st: OpaquePointer?) -> ClipItem {
    func str(_ i: Int32) -> String? { sqlite3_column_text(st, i).map { String(cString: $0) } }
    return ClipItem(id: sqlite3_column_int64(st, 0), kind: ClipItem.Kind(rawValue: str(1) ?? "text") ?? .text, text: str(2) ?? "",
                    image: str(3), app: str(4), created: Date(timeIntervalSince1970: sqlite3_column_double(st, 5)), pinned: sqlite3_column_int(st, 6) != 0)
  }

  func setPinned(_ id: Int64, _ pinned: Bool) { run("UPDATE items SET pinned = ? WHERE id = ?", [pinned ? 1 : 0, id]) }

  func delete(_ id: Int64) {
    if let it = item(id: id), let url = imageURL(it) { try? FileManager.default.removeItem(at: url) }
    run("DELETE FROM items WHERE id = ?", [id])
  }

  /// Clears the history; pinned entries stay.
  func clear() {
    for it in items(limit: .max) where !it.pinned { delete(it.id) }
  }

  var count: Int {
    guard let st = prepare("SELECT COUNT(*) FROM items") else { return 0 }
    defer { sqlite3_finalize(st) }
    return sqlite3_step(st) == SQLITE_ROW ? Int(sqlite3_column_int64(st, 0)) : 0
  }

  /// Keeps the newest `limit` unpinned entries (and their image files).
  private func prune() {
    guard let st = prepare("SELECT id FROM items WHERE pinned = 0 ORDER BY created DESC, id DESC LIMIT -1 OFFSET ?", [limit]) else { return }
    var old: [Int64] = []
    while sqlite3_step(st) == SQLITE_ROW { old.append(sqlite3_column_int64(st, 0)) }
    sqlite3_finalize(st)
    for id in old { delete(id) }
  }
}
