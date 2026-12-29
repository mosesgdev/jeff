// Where a link goes on the iPad (DESIGN.md §12 "iPad", "Browser"): web pages into the pane beside the chat, meetings,
// mail, phone and other apps out to the system, everything that could run or read something here nowhere. Plain rules,
// tested in JeffTests/PadWebTests.swift. The iPhone does not use them.
import Foundation

enum Links {
  enum Way { case inside, outside, never }

  static func way(_ u: URL) -> Way {
    switch u.scheme?.lowercased() {
    case "http", "https": (u.host() ?? "").isEmpty ? .never : meeting(u) ? .outside : .inside
    case nil, "javascript", "vbscript", "file", "data", "blob", "about", "filesystem": .never
    default: .outside
    }
  }

  /// A link that joins a call: the meeting's own app, or Safari, has the camera and the call.
  static func meeting(_ u: URL) -> Bool {
    let host = u.host()?.lowercased() ?? "", path = u.path().lowercased()
    func on(_ d: String) -> Bool { host == d || host.hasSuffix("." + d) }
    if host == "meet.google.com" { return path.range(of: #"^/([a-z]{3}-?[a-z]{4}-?[a-z]{3}|lookup/.+)/?$"#, options: .regularExpression) != nil }
    if on("zoom.us") || on("zoom.com") { return path.range(of: #"^/(j|my|s|w|wc)/."#, options: .regularExpression) != nil }
    if host == "teams.microsoft.com" || host == "teams.live.com" { return path.hasPrefix("/l/meetup-join") || path.hasPrefix("/meet/") }
    return false
  }

  // MARK: What is shown

  /// Text without a share token (`?sk=…`): on screen, for VoiceOver, everywhere. The link that loads keeps it.
  static func shown(_ s: String) -> String {
    guard s.range(of: "sk=", options: .caseInsensitive) != nil || s.range(of: "sk%3D", options: .caseInsensitive) != nil else { return s }
    return s
      .replacingOccurrences(of: #"(?i)([?&#])sk=[^&#\s]*&"#, with: "$1", options: .regularExpression)
      .replacingOccurrences(of: #"(?i)[?&#]sk=[^&#\s]*"#, with: "", options: .regularExpression)
      // The same link packed into another one (a login's way back).
      .replacingOccurrences(of: #"(?i)(%3F|%26|%23)sk%3D[^&#\s%]*"#, with: "", options: .regularExpression)
  }
  static func host(_ u: URL?) -> String {
    guard let h = u?.host(), !h.isEmpty else { return "" }
    return h.lowercased().hasPrefix("www.") ? String(h.dropFirst(4)) : h
  }
  /// Links in a text that show their own address: without the token.
  static func hideTokens(_ a: AttributedString) -> AttributedString {
    var a = a
    for run in a.runs.reversed() where run.link != nil {
      let was = String(a[run.range].characters), now = shown(was)
      if was != now { a.replaceSubrange(run.range, with: AttributedString(now, attributes: run.attributes)) }
    }
    return a
  }

  /// The same page: equal, or the same artifact with or without its token.
  static func same(_ a: URL?, _ b: URL?) -> Bool {
    guard let a, let b else { return false }
    if a == b { return true }
    if let x = MarkdownParse.artifactId(a.absoluteString), x == MarkdownParse.artifactId(b.absoluteString) { return true }
    func plain(_ u: URL) -> String { let s = u.absoluteString; return u.path().count <= 1 && s.hasSuffix("/") ? String(s.dropLast()) : s }
    return plain(a) == plain(b)
  }

  // MARK: What Alex types

  /// An address, a host or a search (as on the Mac, app/browser.cjs); nil = nothing, or an address that never loads.
  static func typed(_ input: String) -> URL? {
    let s = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !s.isEmpty else { return nil }
    func fits(_ p: String) -> Bool { s.range(of: p, options: [.regularExpression, .caseInsensitive]) != nil }
    let local = #"^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?([/?#]|$)"#
    if fits(local) { return URL(string: "http://" + s) }
    if fits(#"^[^\s/?#:]+\.[a-z]{2,}(:\d+)?([/?#]|$)"#) { return URL(string: "https://" + s) }
    if fits(#"^[a-z][\w+.-]*:\S"#) { return URL(string: s).flatMap { way($0) == .never ? nil : $0 } }
    var c = URLComponents(string: "https://www.google.com/search")!
    c.queryItems = [URLQueryItem(name: "q", value: s)]
    return c.url
  }

  /// The link in Safari itself: a plain https link could open the site's own app instead.
  static func safari(_ u: URL) -> URL? {
    guard let s = u.scheme?.lowercased(), s == "http" || s == "https" else { return nil }
    return URL(string: "x-safari-" + u.absoluteString)
  }
}
