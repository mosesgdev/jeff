// The working line under a turn (DESIGN.md "Working line"): while Jeff or T3 works, a free line on the agent's side
// above the composer: a small live Jeff and what happens right now in message size, with a light band running
// over the grey text. The words mirror web/src/lib/working.ts.
import SwiftUI

enum Working {
  private static let words: [(String, String)] = [
    ("^(schreibt)$", "Fasse zusammen"),
    ("^(denkt nach)?$", "Denkt nach"),
    ("gmail|mail", "Lese Mails"),
    ("buzz", "Lese Buzz"),
    ("whatsapp|^wa_", "Lese WhatsApp"),
    ("calendar|gcal|kalender", "Schaue in den Kalender"),
    ("multica|ticket|issue", "Lese Tickets"),
    ("^(search_files|grep|glob|rg)$", "Suche im Code"),
    ("^(read_file|read|notebookread)$", "Lese Dateien"),
    ("^(write_file|write|patch|edit|multiedit|notebookedit|apply_patch)$", "Schreibe Code"),
    ("^(terminal|bash|shell|process_manage|execute_code|exec_command)$", "Arbeite im Terminal"),
    ("^(web_search|websearch)$", "Suche im Web"),
    ("^(web_extract|webfetch)$|^browser", "Lese eine Webseite"),
    ("^vision", "Sehe mir ein Bild an"),
    ("^skill", "Lese Skills"),
    ("^(delegate_task|task|agent)$", "Gebe an einen Subagent"),
    ("^session_search$", "Suche in Sessions"),
    ("^memory$", "Schaue ins Gedächtnis"),
    ("^(todo|todowrite)$", "Plane die Schritte"),
    ("^clarify$", "Formuliere eine Frage"),
  ]

  /// "mcp__gmail__search" → "Lese Mails"; nil / "denkt nach" → "Denkt nach"; "schreibt" → "Fasse zusammen".
  static func word(_ status: String?) -> String {
    let s = (status ?? "").trimmingCharacters(in: .whitespaces)
    if s.contains(" ") && s.lowercased() != "denkt nach" { return s.prefix(1).uppercased() + s.dropFirst() }
    let name = s.hasPrefix("mcp__") ? String(s.components(separatedBy: "__").last ?? s) : s
    for (re, w) in words where name.range(of: re, options: [.regularExpression, .caseInsensitive]) != nil || s.range(of: re, options: [.regularExpression, .caseInsensitive]) != nil {
      return w
    }
    return "Arbeite"
  }
}

/// The line itself: face, 12pt, the word shimmering (static grey with Reduce Motion), crossfading on change.
struct WorkingLine: View {
  /// "Jeff" or "T3".
  let who: String
  let status: String?
  var body: some View {
    let word = Working.word(status)
    HStack(spacing: 12) {
      if who == "T3" {
        Image(systemName: "chevron.left.forwardslash.chevron.right").font(.system(size: 11, weight: .bold)).foregroundStyle(T.ink)
          .frame(width: 26, height: 26).background(T.surface, in: Circle())
      } else {
        MiniJeff(size: 26)
      }
      Shimmer(text: word)
        .id(word)
        .transition(.opacity)
    }
    .animation(.easeInOut(duration: 0.25), value: word)
    .padding(.leading, 4).padding(.top, 4).padding(.bottom, 20)
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("\(who): \(word)")
  }
}

/// A light, native stand-in for the live Jeff at 26pt (one web view per screen is the head's): Jeff's mark,
/// bobbing and blinking while he works. Still with Reduce Motion.
struct MiniJeff: View {
  var size: CGFloat = 26
  @Environment(\.accessibilityReduceMotion) private var still
  var body: some View {
    TimelineView(.animation(minimumInterval: 1.0 / 30, paused: still)) { ctx in
      let t = ctx.date.timeIntervalSinceReferenceDate
      let bob = still ? 0 : sin(t * 2 * .pi / 1.2) * size * 0.06
      let tilt = still ? 0 : sin(t * 2 * .pi / 2.4) * 4
      // A blink: the mark squeezes for a moment every 3 s.
      let phase = t.truncatingRemainder(dividingBy: 3)
      let blink = !still && phase < 0.12 ? 0.88 : 1
      Image("JeffMark").resizable().scaledToFit().foregroundStyle(T.ink)
        .frame(width: size, height: size)
        .scaleEffect(x: 1, y: blink, anchor: .bottom)
        .rotationEffect(.degrees(tilt))
        .offset(y: bob)
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }
}

/// Grey text with a lighter band running over it every 1.5 s.
struct Shimmer: View {
  let text: String
  @Environment(\.accessibilityReduceMotion) private var still
  var body: some View {
    let base = Text(text).font(T.body).foregroundStyle(T.ink2).lineLimit(1)
    if still { base } else {
      base.overlay {
        TimelineView(.animation(minimumInterval: 1.0 / 30)) { ctx in
          let p = ctx.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.5) / 1.5
          GeometryReader { g in
            LinearGradient(colors: [.clear, T.ink.opacity(0.9), .clear], startPoint: .leading, endPoint: .trailing)
              .frame(width: g.size.width * 0.45)
              .offset(x: -g.size.width * 0.45 + p * g.size.width * 1.45)
          }
          .mask(Text(text).font(T.body).lineLimit(1))
        }
      }
    }
  }
}
