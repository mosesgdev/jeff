// What a stored message is called (web twin: web/src/lib/chatKeys.ts). Not its number: Hermes sums up old turns, so after
// the history is read again the same message has another number, and the page then held another text where Alex was
// reading. His messages and notes are named after their words, Jeff's after what stands before them.
import Foundation

enum ChatNames {
  static func of(_ lines: [(jeff: Bool, text: String)]) -> [String] {
    var seen: [String: Int] = [:], before = "0"
    return lines.map { l in
      let name = l.jeff ? "a-\(before)" : "u-\(String(UInt(bitPattern: l.text.hashValue), radix: 36))"
      let n = seen[name, default: 0] + 1
      seen[name] = n
      let key = n > 1 ? "\(name)-\(n)" : name
      if !l.jeff { before = key }
      return key
    }
  }
  /// The server numbers thoughts and words through the whole history (`s12`): here by their place in their own answer.
  static func steps(_ items: [T3Item], of line: String) -> [T3Item] {
    items.enumerated().map { i, x in x.id.wholeMatch(of: /s\d+/) == nil ? x : x.named("\(line).\(i)") }
  }
}
