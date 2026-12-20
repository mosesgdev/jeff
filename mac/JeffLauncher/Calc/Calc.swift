// The launcher's calculator: arithmetic with German numbers (`1,5*2`, `1.200`), percent (`15% von 80`, `100+10%`),
// powers and functions (`2^10`, `sqrt(16)`), units (`5 km in mi`, `3 Tage in Stunden`) and currencies
// (`100 EUR in USD`, rates from CurrencyRates). Foundation only and pure, so CalcTests run it as shipped.
//
// Modelled on Tinycast's calculator (https://github.com/abue-ammar/tinycast, Tinycast/Features/Calculator/Model:
// CalcTokenizer, CalcExpressionParser, CalcPercent, CalcUnits, CalcCurrency; AGPL-3.0, see mac/NOTICE.md): the same
// pipeline (tokens → precedence parser → percent phrases → unit/currency conversion) and percent semantics
// (`a + b%` adds b percent of a). Written anew and much smaller, with German number and word forms.
import Foundation

enum Calc {
  struct Result: Equatable, Sendable {
    let value: Double
    /// The unit or currency of the result as Alex wrote it ("mi", "USD", "Stunden"); nil for a plain number.
    var unit: String?
    /// German, grouped: "1.024", "3,10686 mi".
    var display: String
    /// What ↵ copies: German decimal comma, no grouping, no unit ("3,10686").
    var copy: String
    /// A quiet line under the result ("Kurs der EZB vom 19.12.", "15 % von 80").
    var note: String?
  }

  /// Nil when the text is not a calculation (a plain number, a word, an app's name).
  static func evaluate(_ input: String, rates: CurrencyRates? = nil) -> Result? {
    let s = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard s.count <= 200, s.rangeOfCharacter(from: .decimalDigits) != nil else { return nil }
    if let r = convert(s, rates: rates) { return r }
    var p = Parser(tokens: tokenize(s))
    guard p.tokens != nil, p.hasOperation, let v = p.parse(), v.value.isFinite else { return nil }
    let value = v.percent ? v.value / 100 : v.value
    return Result(value: value, unit: nil, display: format(value, grouped: true), copy: format(value, grouped: false))
  }

  // MARK: Numbers

  /// A number as typed in German or English: "1,5" and "1.5" are one and a half, "1.200" and "1.200,50" use
  /// thousands dots, "1,234.5" an English group comma.
  static func number(_ t: String) -> Double? {
    var s = t
    let dots = s.filter { $0 == "." }.count, commas = s.filter { $0 == "," }.count
    if commas > 0 && dots > 0 {
      // The later mark is the decimal one.
      if s.lastIndex(of: ",")! > s.lastIndex(of: ".")! { s = s.replacingOccurrences(of: ".", with: "").replacingOccurrences(of: ",", with: ".") }
      else { s = s.replacingOccurrences(of: ",", with: "") }
    } else if commas > 0 {
      s = commas == 1 ? s.replacingOccurrences(of: ",", with: ".") : s.replacingOccurrences(of: ",", with: "")
    } else if dots > 0, s.range(of: #"^\d{1,3}(\.\d{3})+$"#, options: .regularExpression) != nil {
      s = s.replacingOccurrences(of: ".", with: "")
    }
    return Double(s)
  }

  /// German: decimal comma, dots between thousands when `grouped`; at most 10 decimals, no float noise.
  static func format(_ v: Double, grouped: Bool) -> String {
    let clean = Double(String(format: "%.12g", v)) ?? v
    if clean != 0, abs(clean) >= 1e15 || abs(clean) < 1e-9 {
      return String(format: "%.6e", clean).replacingOccurrences(of: ".", with: ",")
    }
    let f = NumberFormatter()
    f.locale = Locale(identifier: "de_DE")
    f.numberStyle = .decimal
    f.usesGroupingSeparator = grouped
    f.maximumFractionDigits = 10
    f.minimumFractionDigits = 0
    return f.string(from: NSNumber(value: clean)) ?? String(clean)
  }

  // MARK: Tokens

  enum Token: Equatable, Sendable {
    case num(Double), op(Character), lparen, rparen, word(String)
  }

  static func tokenize(_ s: String) -> [Token]? {
    var out: [Token] = []
    var i = s.startIndex
    while i < s.endIndex {
      let c = s[i]
      if c.isWhitespace { i = s.index(after: i); continue }
      if c.isNumber {
        var j = i
        while j < s.endIndex, s[j].isNumber || ((s[j] == "." || s[j] == ",") && s.index(after: j) < s.endIndex && s[s.index(after: j)].isNumber) {
          j = s.index(after: j)
        }
        guard let v = number(String(s[i..<j])) else { return nil }
        out.append(.num(v))
        i = j
        continue
      }
      if c.isLetter || c == "π" || c == "√" {
        if c == "√" { out.append(.word("sqrt")); i = s.index(after: i); continue }
        var j = i
        while j < s.endIndex, s[j].isLetter || s[j] == "π" { j = s.index(after: j) }
        out.append(.word(String(s[i..<j]).lowercased()))
        i = j
        continue
      }
      switch c {
      case "+", "-", "−", "*", "×", "·", "/", "÷", ":", "^", "%":
        let n: Character = ["−": "-", "×": "*", "·": "*", "÷": "/", ":": "/"][c] ?? c
        out.append(.op(n))
      case "(": out.append(.lparen)
      case ")": out.append(.rparen)
      default: return nil
      }
      i = s.index(after: i)
    }
    return out
  }

  /// Precedence parser: + − < × ÷ < ^ (right) < unary − < postfix % ("15% von 80"), functions and constants.
  struct Parser {
    let tokens: [Token]?
    private var i = 0
    /// False for a lone number: "42" is not a calculation.
    private(set) var hasOperation = false

    init(tokens: [Token]?) {
      self.tokens = tokens
      hasOperation = (tokens ?? []).contains { t in
        switch t {
        case .op, .word: true
        default: false
        }
      }
    }

    struct V { var value: Double; var percent = false }

    mutating func parse() -> V? {
      guard tokens != nil, let v = expr(), i == tokens!.count else { return nil }
      return v
    }

    private var peek: Token? { i < tokens!.count ? tokens![i] : nil }
    private mutating func next() -> Token? { defer { i += 1 }; return peek }

    private mutating func expr() -> V? {
      guard var l = term() else { return nil }
      while case .op(let o)? = peek, o == "+" || o == "-" {
        i += 1
        guard let r = term() else { return nil }
        let base = l.percent ? l.value / 100 : l.value
        // a ± b% changes a by b percent of itself (Tinycast's rule, like every calculator app).
        let rhs = r.percent ? base * r.value / 100 : r.value
        l = V(value: o == "+" ? base + rhs : base - rhs)
      }
      return l
    }

    private mutating func term() -> V? {
      guard var l = power() else { return nil }
      while true {
        if case .op(let o)? = peek, o == "*" || o == "/" {
          i += 1
          guard let r = power() else { return nil }
          let a = l.percent ? l.value / 100 : l.value, b = r.percent ? r.value / 100 : r.value
          guard o == "*" || b != 0 else { return nil }
          l = V(value: o == "*" ? a * b : a / b)
        } else if case .word(let w)? = peek, ["von", "of", "vom"].contains(w), l.percent {
          // "15% von 80": the percent of what follows.
          i += 1
          guard let r = power() else { return nil }
          l = V(value: l.value / 100 * r.value)
        } else if case .word("x")? = peek {
          i += 1
          guard let r = power() else { return nil }
          l = V(value: l.value * r.value)
        } else { return l }
      }
    }

    private mutating func power() -> V? {
      guard let b = unary() else { return nil }
      if case .op("^")? = peek {
        i += 1
        guard let e = power() else { return nil }
        return V(value: pow(b.value, e.value))
      }
      return b
    }

    private mutating func unary() -> V? {
      if case .op("-")? = peek { i += 1; return unary().map { V(value: -$0.value, percent: $0.percent) } }
      if case .op("+")? = peek { i += 1; return unary() }
      guard var v = primary() else { return nil }
      if case .op("%")? = peek { i += 1; v.percent = true }
      return v
    }

    static let functions: [String: @Sendable (Double) -> Double] = [
      "sqrt": { $0.squareRoot() }, "wurzel": { $0.squareRoot() }, "abs": { abs($0) }, "round": { $0.rounded() },
      "runden": { $0.rounded() }, "sin": { sin($0) }, "cos": { cos($0) }, "tan": { tan($0) },
      "ln": { log($0) }, "log": { log10($0) }, "exp": { exp($0) },
    ]

    private mutating func primary() -> V? {
      switch next() {
      case .num(let v)?: return V(value: v)
      case .lparen?:
        guard let v = expr(), case .rparen? = next() else { return nil }
        return v
      case .word(let w)?:
        if w == "pi" || w == "π" { return V(value: .pi) }
        if w == "e" { return V(value: M_E) }
        guard let f = Self.functions[w] else { return nil }
        guard let a = unary() else { return nil }
        let r = f(a.value)
        return r.isNaN ? nil : V(value: r)
      default: return nil
      }
    }
  }

  // MARK: Units and currencies

  enum Category: String, Sendable { case length, mass, time, volume, data, speed, area, temperature, currency }

  struct Unit: Sendable { let category: Category; let factor: Double }

  static let units: [String: Unit] = {
    var u: [String: Unit] = [:]
    func add(_ c: Category, _ f: Double, _ names: String) { for n in names.split(separator: " ") { u[String(n)] = Unit(category: c, factor: f) } }
    add(.length, 0.001, "mm millimeter")
    add(.length, 0.01, "cm zentimeter")
    add(.length, 0.1, "dm")
    add(.length, 1, "m meter")
    add(.length, 1000, "km kilometer")
    add(.length, 0.0254, "in zoll inch inches")
    add(.length, 0.3048, "ft fuß fuss feet foot")
    add(.length, 0.9144, "yd yard yards")
    add(.length, 1609.344, "mi meile meilen mile miles")
    add(.length, 1852, "sm seemeile seemeilen nmi")
    add(.mass, 1e-6, "mg milligramm")
    add(.mass, 0.001, "g gramm")
    add(.mass, 1, "kg kilo kilogramm")
    add(.mass, 1000, "t tonne tonnen")
    add(.mass, 0.028349523125, "oz unze unzen ounce ounces")
    add(.mass, 0.45359237, "lb lbs pound pounds")
    add(.time, 0.001, "ms millisekunde millisekunden")
    add(.time, 1, "s sek sekunde sekunden sec second seconds")
    add(.time, 60, "min minute minuten minutes")
    add(.time, 3600, "h std stunde stunden hour hours")
    add(.time, 86400, "d tag tage tagen day days")
    add(.time, 604_800, "woche wochen week weeks")
    add(.time, 2_629_746, "monat monate monaten month months")
    add(.time, 31_556_952, "jahr jahre jahren year years")
    add(.volume, 0.001, "ml milliliter")
    add(.volume, 0.01, "cl")
    add(.volume, 0.1, "dl")
    add(.volume, 1, "l liter litre")
    add(.volume, 1000, "m3 m³ kubikmeter")
    add(.volume, 3.785411784, "gal gallone gallonen gallon gallons")
    add(.data, 1, "b byte bytes")
    add(.data, 1e3, "kb kilobyte")
    add(.data, 1e6, "mb megabyte")
    add(.data, 1e9, "gb gigabyte")
    add(.data, 1e12, "tb terabyte")
    add(.data, 1024, "kib")
    add(.data, 1_048_576, "mib")
    add(.data, 1_073_741_824, "gib")
    add(.speed, 1, "m/s")
    add(.speed, 1 / 3.6, "km/h kmh")
    add(.speed, 0.44704, "mph")
    add(.speed, 0.514444, "kn knoten")
    add(.area, 1, "m2 m² qm")
    add(.area, 1e-4, "cm2 cm²")
    add(.area, 1e6, "km2 km²")
    add(.area, 1e4, "ha hektar")
    add(.area, 4046.8564224, "acre acres")
    add(.temperature, 0, "c °c celsius grad")
    add(.temperature, 1, "f °f fahrenheit")
    add(.temperature, 2, "k kelvin")
    return u
  }()

  /// Currency words and signs → ISO code; any three-letter code the rates know works too.
  static let currencyNames: [String: String] = [
    "€": "EUR", "euro": "EUR", "eur": "EUR", "$": "USD", "dollar": "USD", "usd": "USD", "£": "GBP", "pfund": "GBP",
    "gbp": "GBP", "franken": "CHF", "chf": "CHF", "yen": "JPY", "jpy": "JPY", "¥": "JPY",
  ]

  static func currency(_ w: String, rates: CurrencyRates?) -> String? {
    let l = w.lowercased()
    if let c = currencyNames[l] { return c }
    let u = w.uppercased()
    if u.count == 3, u.allSatisfy(\.isLetter), rates?.rates[u] != nil { return u }
    return nil
  }

  /// "<amount> <unit> in|to|nach <unit>", the amount any expression ("2*3 km in m", "€100 in USD").
  static func convert(_ s: String, rates: CurrencyRates?) -> Result? {
    let pattern = #"^(.*?[\d)])\s*([^\d\s()][^\d()]*?)\s+(?:in|to|nach|zu|als)\s+([^\d\s()][^\d()]*?)\s*$"#
    var text = s
    // A sign in front ("€100 in USD", "$5 in EUR") moves behind the amount.
    if let m = text.firstMatch(of: #/^([€$£¥])\s*(.+?)\s+(in|to|nach|zu|als)\s+(.+)$/#) {
      text = "\(m.output.2) \(m.output.1) \(m.output.3) \(m.output.4)"
    }
    guard let re = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive),
          let m = re.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
          let ra = Range(m.range(at: 1), in: text), let rf = Range(m.range(at: 2), in: text), let rt = Range(m.range(at: 3), in: text) else { return nil }
    let fromWord = String(text[rf]).trimmingCharacters(in: .whitespaces), toWord = String(text[rt]).trimmingCharacters(in: .whitespaces)
    var p = Parser(tokens: tokenize(String(text[ra])))
    guard let amount = p.parse()?.value, amount.isFinite else { return nil }

    // Currencies
    if let from = currency(fromWord, rates: rates), let to = currency(toWord, rates: rates) {
      guard let rates, let a = rates.rates[from], let b = rates.rates[to], a > 0 else {
        return Result(value: .nan, unit: toWord, display: "Keine Kurse", copy: "", note: "Wechselkurse werden geladen, sobald das Netz da ist.")
      }
      let v = amount / a * b
      let f = DateFormatter(); f.dateFormat = "d.M."; f.timeZone = TimeZone(identifier: "Europe/Berlin")
      let display = format((v * 100).rounded() / 100, grouped: true)
      return Result(value: v, unit: toWord, display: "\(display) \(toWord)", copy: format((v * 100).rounded() / 100, grouped: false),
                    note: "\(format(amount, grouped: true)) \(fromWord) · Kurs der EZB vom \(f.string(from: rates.date))")
    }
    // Units
    guard let fu = units[fromWord.lowercased()], let tu = units[toWord.lowercased()], fu.category == tu.category else { return nil }
    let v: Double
    if fu.category == .temperature {
      let kelvin: Double = switch fu.factor { case 0: amount + 273.15; case 1: (amount - 32) * 5 / 9 + 273.15; default: amount }
      v = switch tu.factor { case 0: kelvin - 273.15; case 1: (kelvin - 273.15) * 9 / 5 + 32; default: kelvin }
    } else {
      v = amount * fu.factor / tu.factor
    }
    let rounded = Double(String(format: "%.6g", v)) ?? v
    return Result(value: v, unit: toWord, display: "\(format(rounded, grouped: true)) \(toWord)", copy: format(rounded, grouped: false),
                  note: "\(format(amount, grouped: true)) \(fromWord)")
  }
}

/// Exchange rates as units per one EUR (the ECB's daily reference rates), with their date.
struct CurrencyRates: Codable, Equatable, Sendable {
  var date: Date
  var fetched: Date
  var rates: [String: Double]

  /// The ECB's daily XML: `<Cube time='2026-12-19'>` and `<Cube currency='USD' rate='1.0432'/>`.
  static func parseECB(_ data: Data, now: Date = .now) -> CurrencyRates? {
    guard let xml = String(data: data, encoding: .utf8) else { return nil }
    var rates: [String: Double] = ["EUR": 1]
    for m in xml.matches(of: #/currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]/#) {
      if let r = Double(m.output.2), r > 0 { rates[String(m.output.1)] = r }
    }
    guard rates.count > 1 else { return nil }
    let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.timeZone = TimeZone(identifier: "Europe/Berlin")
    let date = xml.firstMatch(of: #/time=['"](\d{4}-\d{2}-\d{2})['"]/#).flatMap { f.date(from: String($0.output.1)) } ?? now
    return CurrencyRates(date: date, fetched: now, rates: rates)
  }
}

/// Loads the rates once a day and keeps the last ones on disk, so conversions work offline with the last known day.
@MainActor
final class RatesStore {
  private(set) var current: CurrencyRates?
  private let file: URL
  private var loading = false
  static let source = URL(string: "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml")!

  init(dir: URL = ClipboardStore.defaultDir) {
    file = dir.appendingPathComponent("rates.json")
    if let d = try? Data(contentsOf: file) { current = try? JSONDecoder().decode(CurrencyRates.self, from: d) }
  }

  /// Fetches when the last fetch is older than a day (or there is none). Failures keep the last rates.
  func refreshIfStale(now: Date = .now) {
    guard !loading, current.map({ now.timeIntervalSince($0.fetched) > 86_400 }) ?? true else { return }
    loading = true
    Task {
      defer { loading = false }
      var r = URLRequest(url: Self.source, timeoutInterval: 15)
      r.setValue("JeffLauncher", forHTTPHeaderField: "User-Agent")
      guard let (data, res) = try? await URLSession.shared.data(for: r), (res as? HTTPURLResponse)?.statusCode == 200,
            let rates = CurrencyRates.parseECB(data) else { return }
      current = rates
      try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
      try? JSONEncoder().encode(rates).write(to: file, options: .atomic)
    }
  }
}
