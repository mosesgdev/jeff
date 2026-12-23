// `Jeff Launcher --shots <dir>`: the real panel views rendered offscreen into PNGs, light and dark, with example
// data (no server, no real clipboard, nothing written into Jeff). The window is never ordered on screen: the
// hosting view draws into a bitmap (cacheDisplay). For the report and DESIGN.md checks.
import AppKit
import SwiftUI

@MainActor
enum Shots {
  static func run(into dir: URL) {
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("jeff-launcher-shots-\(UUID().uuidString)")
    let clips = ClipboardStore(dir: tmp)
    seed(clips)
    let jeff = JeffStore()
    jeff.config = try? JSONDecoder().decode(AppConfig.self, from: Data(config.utf8))
    jeff.sessions = (try? JSONDecoder().decode([Session].self, from: Data(sessions(now: HomeStatus.now()).utf8))) ?? []
    jeff.online = true
    let l = Launcher(jeff: jeff, clipStore: clips)
    l.trusted = true
    l.hintDismissed = true
    l.apps = Apps.installed()
    l.running = running
    l.windows = windows
    l.reloadClips()
    l.rates = CurrencyRates(date: Date(timeIntervalSince1970: 1_797_638_400), fetched: .now, rates: ["EUR": 1, "USD": 1.0432, "GBP": 0.8291, "CHF": 0.9378])

    Measure.on = true
    var table = "| Bild | Zeile | Status-Slot Mitte | Wort-Kante | Titel-Ende | Statusspalte / Zeit ab | Luft |\n| --- | --- | --- | --- | --- | --- | --- |\n"
    func shot(_ name: String, _ setup: () -> Void) {
      setup()
      for (look, app) in [("light", NSAppearance.Name.aqua), ("dark", .darkAqua)] {
        Measure.frames = [:]
        render(LauncherView(launcher: l), appearance: app, to: dir.appendingPathComponent("\(name)-\(look).png"))
        table += measured("\(name)-\(look)")
      }
    }

    jeff.usage = usage((42, 61), (18, 35), 28)
    shot("1-braucht-dich") { l.st = PanelState() }
    shot("2-treffer") { l.st = PanelLogic.typed(PanelState(), "ter") }
    shot("3-antwort") {
      l.st = PanelState(stack: [.launcher, .answer], query: "", sel: 0, session: "s-answer")
      jeff.turns = [
        Turn(id: "1", role: .me, text: "Wann ist der Termin mit dem Steuerberater und was muss ich mitbringen?"),
        Turn(id: "2", role: .jeff, text: answer),
      ]
    }
    shot("4-switcher") { l.st = .root(.switcher); l.st.sel = 1 }
    shot("5-zwischenablage") { l.st = .root(.clipboard); l.reloadClips(); l.st.sel = 1 }
    shot("6-bedienungshilfen") { l.trusted = false; l.hintDismissed = false; jeff.turns = []; l.st = PanelState() }
    l.trusted = true
    l.hintDismissed = true
    shot("7-rechner-zahl") { l.st = PanelLogic.typed(PanelState(), "(1200-300)/4") }
    shot("8-rechner-waehrung") { l.st = PanelLogic.typed(PanelState(), "100 EUR in USD") }
    shot("9-rechner-einheit") { l.st = PanelLogic.typed(PanelState(), "5 km in mi") }
    shot("10-quick-action-vorschau") {
      l.textJob = TextJob(action: .formal, original: "hey, schick mir bitte bis morgen die zahlen fürs Q4, brauch die für den termin mit der bank")
      l.st = PanelState(stack: [.actions, .actionResult], query: "", sel: 0, session: "s-text")
      jeff.turns = [Turn(id: "t1", role: .me, text: "…"), Turn(id: "t2", role: .jeff, text: "<text>Hallo, könnten Sie mir bitte bis morgen die Zahlen für das vierte Quartal schicken? Ich benötige sie für den Termin mit der Bank. Vielen Dank!</text>")]
    }
    shot("11-quick-actions") { l.st = PanelState(stack: [.actions]); jeff.turns = [] }
    shot("12-farbe") { l.picked = ColorValue("#4f7d8f"); l.st = PanelState(stack: [.color]) }
    shot("13-bild-vorschau") { l.st = .root(.clipboard); l.reloadClips(); l.st.sel = l.clips.firstIndex { $0.kind == .image } ?? 0 }
    // The usage strip: from 80 %, full, one window missing, nothing available; and the longest launcher.
    l.st = PanelState()
    shot("14-nutzung-ab-80") { jeff.usage = usage((86, 61), nil, 28) }
    shot("15-nutzung-100") { jeff.usage = usage((100, 100), (0, 80), 100) }
    shot("16-nutzung-teilweise") { jeff.usage = usage((nil, 61), (79, nil), nil) }
    shot("17-nutzung-nicht-verfuegbar") { jeff.usage = UsageAccount.unknown }
    shot("18-volle-liste") {
      jeff.usage = usage((86, 61), nil, 28)
      l.trusted = false
      l.hintDismissed = false
      let more = (try? JSONDecoder().decode([Session].self, from: Data(full(now: HomeStatus.now()).utf8))) ?? []
      jeff.sessions += more
    }
    try? FileManager.default.removeItem(at: tmp)
    try? table.write(to: dir.appendingPathComponent("messung.md"), atomically: true, encoding: .utf8)
    print(dir.path)
  }

  /// The probes of one picture as table rows (points; the PNGs are @2x). Header mark first, then each list row.
  static func measured(_ shot: String) -> String {
    let f = Measure.frames
    func n(_ v: CGFloat) -> String { String(format: "%.1f", v) }
    var out = ""
    if let h = f["header.mark"] { out += "| \(shot) | Kopf-Marke | – | – | – | Mitte x \(n(h.midX)) | – |\n" }
    for i in 0..<20 {
      if let t = f["row\(i).title"], let st = f["row\(i).status"] {
        let slot = f["row\(i).slot"].map { n($0.midX) } ?? "–"
        let word = f["row\(i).word"].map { n($0.minX) } ?? "–"
        let mark = f["row\(i).mark"].map { " (Marke \(n($0.midX)))" } ?? ""
        out += "| \(shot) | \(i)\(mark) | \(slot) | \(word) | \(n(t.maxX)) | \(n(st.minX)) | \(n(st.minX - t.maxX)) |\n"
      }
      if let t = f["clip\(i).title"], let tm = f["clip\(i).time"] {
        out += "| \(shot) | Clip \(i) | – | – | \(n(t.maxX)) | Zeit \(n(tm.minX)) | \(n(tm.minX - t.maxX)) |\n"
      }
    }
    return out
  }

  /// Draws a view into a PNG without showing a window.
  static func render<V: View>(_ view: V, appearance: NSAppearance.Name, to url: URL) {
    // A backdrop like a desktop, so the card's edge and shadow read in the picture.
    let ground = appearance == .darkAqua ? Color(white: 0.1) : Color(white: 0.86)
    let host = NSHostingView(rootView: ZStack { ground; view }.environment(\.colorScheme, appearance == .darkAqua ? .dark : .light))
    let size = PanelController.size
    let w = NSWindow(contentRect: NSRect(origin: NSPoint(x: -20000, y: -20000), size: size), styleMask: [.borderless], backing: .buffered, defer: false)
    w.appearance = NSAppearance(named: appearance)
    w.backgroundColor = .clear
    w.isOpaque = false
    w.contentView = host
    host.frame = NSRect(origin: .zero, size: size)
    // Let SwiftUI lay out and measure (list heights come from geometry changes) before drawing.
    for _ in 0..<4 {
      host.layoutSubtreeIfNeeded()
      RunLoop.main.run(until: Date().addingTimeInterval(0.15))
    }
    guard let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { return }
    host.cacheDisplay(in: host.bounds, to: rep)
    try? rep.representation(using: .png, properties: [:])?.write(to: url)
    w.contentView = nil
  }

  // MARK: Example data

  /// Usage of the three accounts in percent (nil = not available), resets in 2 h 20 min and 3 days.
  static func usage(_ immo: (Double?, Double?)?, _ make: (Double?, Double?)?, _ codex: Double?) -> [UsageAccount] {
    let ms = Date.now.timeIntervalSince1970 * 1000
    func w(_ k: UsageAccount.Window.Kind, _ v: Double?) -> UsageAccount.Window {
      .init(kind: k, used: v, resetsAt: ms + (k == .session ? 8_400_000 : 3 * 86_400_000), validUntil: v == nil ? nil : ms + 600_000)
    }
    return zip(UsageAccount.unknown, [[immo?.0, immo?.1], [make?.0, make?.1], [codex]]).map { a, v in
      UsageAccount(id: a.id, label: a.label, provider: a.provider, windows: zip(a.windows, v).map { w($0.kind, $1) })
    }
  }

  /// Enough waiting and recent sessions to fill the list.
  static func full(now: Double) -> String {
    let rows = (0..<8).map { i in
      let t = now - Double(5 + i) * 60_000
      return """
        {"id":"s-full-\(i)","harness":"hermes","area":"immo","title":"Weitere Session \(i + 1)","state":"\(i < 4 ? "waiting" : "replied")","preview":"Passt das so?","archived":false,"parent":null,
         "answer":null,"closedAt":null,"ask":null,"stateAt":\(t),"updatedAt":\(t),"activeAt":\(t)}
        """
    }
    return "[" + rows.joined(separator: ",") + "]"
  }

  static let config = """
    {"user":{"name":"Alex"},"agent":{"name":"Jeff"},"areas":[
      {"id":"immo","label":"Immoautomation","color":"#4f7d8f"},
      {"id":"privat","label":"Privat","color":"#b08a4f"},
      {"id":"jeff","label":"Jeff","color":"#8a6fb0"}]}
    """

  static func sessions(now: Double) -> String {
    let m = 60_000.0
    func s(_ id: String, _ area: String?, _ title: String, _ state: String, _ ago: Double, preview: String? = nil, ask: String? = nil, harness: String = "hermes", seen: Bool = false) -> String {
      let t = now - ago * m
      let a = area.map { "\"\($0)\"" } ?? "null"
      let p = preview.map { "\"\($0)\"" } ?? "null"
      let k = ask ?? "null"
      return """
        {"id":"\(id)","harness":"\(harness)","area":\(a),"title":"\(title)","state":"\(state)","preview":\(p),"archived":false,"parent":null,
         "answer":null,"closedAt":null,"ask":\(k),"stateAt":\(t),"updatedAt":\(t),"activeAt":\(t)\(seen ? ",\"seenAt\":\(t + 1)" : "")}
        """
    }
    let list = [
      s("s-approve", "immo", "Exposé-Export nach Propstack", "waiting", 4, preview: "Freigabe: Dateien in sma-saas/exports überschreiben"),
      s("s-ask", "privat", "Termin Steuerberater vorbereiten", "waiting", 12, preview: "Soll ich den Termin am Dienstag oder Donnerstag vorschlagen?",
        ask: #"{"question":"Soll ich den Termin am Dienstag oder Donnerstag vorschlagen?","options":[{"label":"Dienstag","description":null,"reply":null},{"label":"Donnerstag","description":null,"reply":null}],"groups":null}"#),
      s("s-run", "immo", "Release-Notizen für die Beta", "running", 2),
      s("s-answer", nil, "Wann ist der Termin mit dem Steuerberater", "replied", 25, preview: "Am Donnerstag um 10:00."),
      s("s-t3", "jeff", "Mac-Launcher: Zwischenablage", "replied", 48, preview: "Fertig.", harness: "t3", seen: true),
      s("s-idle", "privat", "Urlaub im März planen", "idle", 180),
      s("s-text", nil, "Text: Förmlicher", "replied", 1).replacingOccurrences(of: "\"archived\":false", with: "\"archived\":true"),
    ]
    return "[" + list.joined(separator: ",") + "]"
  }

  static let answer = """
    Der Termin ist am **Donnerstag, 19. Dezember, um 10:00** bei Kanzlei Weber (Video-Call, Link im Kalender).

    Mitbringen solltest du:
    1. Belege für Arbeitszimmer und Fahrtkosten 2026
    2. Die Nebenkostenabrechnung der Wohnung
    3. Den Bescheid vom letzten Jahr

    Soll ich dir die Belege aus Drive in einem Ordner sammeln?
    """

  static let running: [RunningApp] = [
    RunningApp(pid: 101, name: "Safari", path: "/Applications/Safari.app"),
    RunningApp(pid: 102, name: "Mail", path: "/System/Applications/Mail.app"),
    RunningApp(pid: 103, name: "Notizen", path: "/System/Applications/Notes.app"),
    RunningApp(pid: 104, name: "Terminal", path: "/System/Applications/Utilities/Terminal.app"),
    RunningApp(pid: 105, name: "Kalender", path: "/System/Applications/Calendar.app"),
  ]

  static let windows: [WindowEntry] = [
    WindowEntry(pid: 101, app: "Safari", title: "Propstack – Objekte", index: 0),
    WindowEntry(pid: 101, app: "Safari", title: "Tinycast – GitHub", index: 1),
    WindowEntry(pid: 102, app: "Mail", title: "Posteingang – 3 ungelesen", index: 0),
    WindowEntry(pid: 103, app: "Notizen", title: "Einkauf", index: 0, minimized: true),
    WindowEntry(pid: 104, app: "Terminal", title: "jeff — zsh — 120×40", index: 0),
  ]

  static func seed(_ s: ClipboardStore) {
    let t = Date().addingTimeInterval(-3600)
    s.add(ClipCapture(kind: .text, text: "Mo–Fr 9–18 Uhr, Sa nach Vereinbarung", app: "Notizen"), at: t)
    s.add(ClipCapture(kind: .file, text: "/System/Applications/Calendar.app", app: "Finder"), at: t.addingTimeInterval(300))
    s.add(ClipCapture(kind: .color, text: "#4f7d8f", app: "Figma"), at: t.addingTimeInterval(600))
    if let png = swatchPNG() { s.add(ClipCapture(kind: .image, text: "", png: png, app: "Vorschau"), at: t.addingTimeInterval(900)) }
    s.add(ClipCapture(kind: .text, text: "Hallo Frau Weber,\n\nanbei die Belege für 2026. Den Bescheid bringe ich am Donnerstag mit.\n\nViele Grüße\nAlex", app: "Mail"), at: t.addingTimeInterval(1200))
    if let pin = s.add(ClipCapture(kind: .text, text: "DE89 3704 0044 0532 0130 00", app: "Notizen"), at: t.addingTimeInterval(60)) { s.setPinned(pin.id, true) }
  }

  /// A photo-like picture for the image entry (sky, sun, hills), so the list's tile shows a real thumbnail.
  static func swatchPNG() -> Data? {
    let size = NSSize(width: 640, height: 400)
    let img = NSImage(size: size)
    img.lockFocus()
    NSGradient(starting: NSColor(srgbRed: 0.98, green: 0.72, blue: 0.45, alpha: 1), ending: NSColor(srgbRed: 0.36, green: 0.55, blue: 0.86, alpha: 1))?
      .draw(in: NSRect(origin: .zero, size: size), angle: 90)
    NSColor(srgbRed: 1, green: 0.93, blue: 0.7, alpha: 1).setFill()
    NSBezierPath(ovalIn: NSRect(x: 420, y: 190, width: 110, height: 110)).fill()
    for (y, c) in [(170.0, NSColor(srgbRed: 0.33, green: 0.5, blue: 0.4, alpha: 1)), (110.0, NSColor(srgbRed: 0.2, green: 0.36, blue: 0.29, alpha: 1))] {
      let p = NSBezierPath()
      p.move(to: NSPoint(x: 0, y: 0)); p.line(to: NSPoint(x: 0, y: y))
      p.curve(to: NSPoint(x: 640, y: y - 30), controlPoint1: NSPoint(x: 200, y: y + 90), controlPoint2: NSPoint(x: 420, y: y - 100))
      p.line(to: NSPoint(x: 640, y: 0)); p.close()
      c.setFill(); p.fill()
    }
    img.unlockFocus()
    return img.tiffRepresentation.flatMap { NSBitmapImageRep(data: $0)?.representation(using: .png, properties: [:]) }
  }
}
