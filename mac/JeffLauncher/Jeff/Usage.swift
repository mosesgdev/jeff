// How much of the subscriptions is used, as Jeff's server says it (GET /api/usage, server/usage/). The launcher only
// draws: it shows what it has at once and never waits. `used` is percent used, 0 to 100.
import Foundation

struct UsageAccount: Decodable, Equatable, Identifiable, Sendable {
  struct Window: Decodable, Equatable, Sendable {
    enum Kind: String, Decodable, Sendable { case session, week }
    let kind: Kind
    var used: Double?
    var resetsAt: Double?
    /// Epoch ms; past it the number is no longer shown (too old, or its reset has passed), also without the server.
    var validUntil: Double?
  }
  let id: String
  let label: String
  let provider: String
  let windows: [Window]

  /// Before the first answer: the same three accounts, nothing available.
  static let unknown: [UsageAccount] = [
    UsageAccount(id: "team-immo", label: "team-immo", provider: "claude", windows: [Window(kind: .session), Window(kind: .week)]),
    UsageAccount(id: "team-make", label: "team-make", provider: "claude", windows: [Window(kind: .session), Window(kind: .week)]),
    UsageAccount(id: "codex", label: "Codex", provider: "openai", windows: [Window(kind: .week)]),
  ]
}

struct UsageList: Decodable { let accounts: [UsageAccount] }

/// One window as the strip shows it.
struct UsageLine: Equatable {
  let kind: UsageAccount.Window.Kind
  /// Whole percent used, nil = not available.
  let percent: Int?
  let reset: Date?

  init(_ w: UsageAccount.Window, now: Date) {
    kind = w.kind
    let ok = w.validUntil.map { $0 > now.timeIntervalSince1970 * 1000 } ?? false
    percent = ok ? w.used.map { Int(min(100, max(0, $0)).rounded()) } : nil
    reset = percent == nil ? nil : w.resetsAt.map { Date(timeIntervalSince1970: $0 / 1000) }
  }

  /// From 80 % the ring and the number turn orange: what is shown decides, so "80 %" is never green.
  var hot: Bool { (percent ?? 0) >= 80 }
  var word: String { kind == .session ? "5 Std." : "Woche" }

  /// The time for the five hours and for a reset today, else the weekday ("Fr").
  func resetText(now: Date, calendar: Calendar = .current) -> String? {
    guard let reset else { return nil }
    let time = kind == .session || calendar.isDate(reset, inSameDayAs: now)
    return reset.formatted(Self.style(calendar, time ? "HH:mm" : "EEEEEE"))
  }

  var spoken: String {
    let w = kind == .session ? "5 Stunden" : "Woche"
    guard let percent else { return "\(w) nicht verfügbar" }
    return "\(w) \(percent) Prozent verbraucht"
  }

  func spoken(now: Date, calendar: Calendar = .current) -> String {
    guard let reset, let short = resetText(now: now, calendar: calendar) else { return spoken }
    return "\(spoken), Reset \(short.contains(":") ? "um \(short) Uhr" : "am \(reset.formatted(Self.style(calendar, "EEEE")))")"
  }

  private static func style(_ c: Calendar, _ f: String) -> UsageDate { UsageDate(format: f, zone: c.timeZone) }
}

private struct UsageDate: FormatStyle {
  let format: String
  let zone: TimeZone
  func format(_ d: Date) -> String {
    let f = DateFormatter()
    f.locale = Locale(identifier: "de_AT")
    f.timeZone = zone
    f.dateFormat = format
    // "Fr." in some system versions; the strip shows "Fr".
    return f.string(from: d).replacingOccurrences(of: ".", with: "")
  }
}
