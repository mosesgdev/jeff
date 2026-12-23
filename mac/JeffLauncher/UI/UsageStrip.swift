// The subscriptions' usage under the launcher's list, only without text (DESIGN.md "Mac-Launcher", Alex, 23 Dec):
// per account a double ring around its logo, outside the five hours, inside (60 %) the week. Nothing animates.
import SwiftUI

struct UsageStrip: View {
  let accounts: [UsageAccount]
  let now: Date

  var body: some View {
    HStack(spacing: 20) {
      ForEach(accounts) { UsageCell(account: $0, now: now).frame(maxWidth: .infinity, alignment: .leading) }
    }
    .padding(M.inset)
    .overlay(alignment: .top) { Rectangle().fill(M.hair).frame(height: 1) }
    .transaction { $0.animation = nil }
  }
}

struct UsageCell: View {
  let account: UsageAccount
  let now: Date

  private var lines: [UsageLine] { account.windows.map { UsageLine($0, now: now) } }

  var body: some View {
    let lines = lines
    let off = lines.allSatisfy { $0.percent == nil }
    HStack(spacing: 12) {
      ZStack {
        ForEach(lines, id: \.kind) { UsageRing(line: $0) }
        logo.frame(width: 16, height: 16).opacity(off ? 0.45 : 1)
      }
      .frame(width: 56, height: 56)
      VStack(alignment: .leading, spacing: 0) {
        Text(account.label).font(.system(size: 13, weight: .semibold)).foregroundStyle(M.ink).lineLimit(1).frame(height: 18).padding(.bottom, 1)
        if off {
          Text("nicht verfügbar").foregroundStyle(M.muted).frame(height: 17)
        } else {
          ForEach(lines, id: \.kind) { row($0).frame(height: 17) }
        }
      }
      .font(.system(size: 11).monospacedDigit())
      .lineLimit(1)
      .fixedSize(horizontal: true, vertical: false)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(account.label)
    .accessibilityValue(off ? "nicht verfügbar" : lines.map { $0.spoken(now: now) }.joined(separator: "; "))
  }

  private func row(_ l: UsageLine) -> some View {
    HStack(spacing: 4) {
      Text(l.word).foregroundStyle(M.muted).frame(width: 36, alignment: .leading)
      if let p = l.percent {
        Text("\(p) %").fontWeight(.semibold).foregroundStyle(l.hot ? M.hotText : M.ink).fixedSize().frame(width: 34, alignment: .trailing)
        if let r = l.resetText(now: now) { Text("↻ \(r)").foregroundStyle(M.muted).padding(.leading, 6) }
      } else {
        Text("nicht verfügbar").foregroundStyle(M.muted)
      }
    }
  }

  @ViewBuilder private var logo: some View {
    if account.provider == "openai" {
      Image("OpenAIMark").resizable().scaledToFit().foregroundStyle(Color.dyn("#000000", "#ffffff"))
    } else {
      Image("ClaudeMark").resizable().scaledToFit()
    }
  }
}

/// One ring: the track, and what is used of it from the top, clockwise. Not available: only a dashed track.
struct UsageRing: View {
  let line: UsageLine
  private var radius: CGFloat { line.kind == .session ? 25.5 : 18.5 }
  /// 2 on, 4 off, stretched to a whole number of dashes, so no seam shows where the ring closes.
  private var dash: [CGFloat] {
    let length = 2 * .pi * radius
    let step = length / (length / 6).rounded()
    return [step / 3, step * 2 / 3]
  }

  var body: some View {
    ZStack {
      Circle().stroke(M.track, style: StrokeStyle(lineWidth: 4, dash: line.percent == nil ? dash : []))
      if let p = line.percent, p > 0 {
        Circle().trim(from: 0, to: CGFloat(p) / 100)
          .stroke(line.hot ? M.hot : M.ok, style: StrokeStyle(lineWidth: 4, lineCap: .round))
          .rotationEffect(.degrees(-90))
          .opacity(line.kind == .week ? 0.6 : 1)
      }
    }
    .frame(width: radius * 2, height: radius * 2)
  }
}
