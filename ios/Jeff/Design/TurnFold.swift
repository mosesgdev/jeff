// A finished turn of the agent: the whole way folded into one row over the answer ("2:40 gearbeitet · 5 Zwischenstände",
// Core/TurnSum.swift; web: AgentTurn in Turn.tsx). Open: one line per Zwischenstand (clock time where the data has it,
// first sentence; a tap shows the whole text), tools and thoughts one level deeper. A failed step shows on the folded
// row already. While the turn runs, its steps and words stand open in order.
import SwiftUI

struct AgentRunView: View {
  let run: AgentRun
  var live = false
  @State private var open: Bool
  @Environment(\.chatFollower) private var follower

  init(run: AgentRun, live: Bool = false, startOpen: Bool = false) {
    self.run = run
    self.live = live
    _open = State(initialValue: startOpen)
  }

  var body: some View {
    let p = TurnSum.split(run.items, live: live)
    Group { rows(p) }
      .onChange(of: live) {
        guard !live else { return }
        let stay = Set(p.answer.map(\.id))
        follower?.gone(Self.groups(run.items).map(\.id).filter { !stay.contains($0) })
      }
  }
  @ViewBuilder private func rows(_ p: TurnParts) -> some View {
    if live {
      ForEach(Self.groups(run.items)) { g in
        if let t = g.text { MarkdownText(text: t).environment(\.chatMarkBase, g.id) } else { StepsGroup(items: g.steps).chatMark(g.id) }
      }
    } else {
      if !p.way.isEmpty {
        VStack(alignment: .leading, spacing: T.s05) {
          TraceRow(icon: "checklist", name: TurnSum.summary(took: run.took, updates: p.updates.count, cut: run.cut), state: p.failed ? .bad : nil, canOpen: true, lines: 2, open: $open)
          if open {
            VStack(alignment: .leading, spacing: T.s05) {
              if p.updates.isEmpty { ForEach(p.steps) { StepRow(item: $0) } } else {
                ForEach(p.updates) { UpdateRow(item: $0) }
                if !p.steps.isEmpty { DeepSteps(steps: p.steps, failed: p.failed) }
              }
            }
            .padding(.leading, T.s3)
            .overlay(alignment: .leading) { Rectangle().fill(T.hair).frame(width: 1) }
            .transition(.opacity)
          }
        }
      }
      ForEach(p.answer) { MarkdownText(text: $0.text ?? "").environment(\.chatMarkBase, $0.id) }
    }
  }

  private struct Block: Identifiable { let id: String; var text: String? = nil; var steps: [T3Item] = [] }
  private static func groups(_ items: [T3Item]) -> [Block] {
    var out: [Block] = []
    for it in items {
      if it.kind == "assistant" { out.append(Block(id: it.id, text: it.text ?? "")) }
      else if let l = out.last, l.text == nil { out[out.count - 1].steps.append(it) }
      else { out.append(Block(id: "steps:\(it.id)", steps: [it])) }
    }
    return out
  }
}

private struct UpdateRow: View {
  let item: T3Item
  @State private var open = false
  @Environment(\.chatFollower) private var follower
  var body: some View {
    VStack(alignment: .leading, spacing: T.s05) {
      Button { if !open { follower?.reads() }; withAnimation(.snappy(duration: 0.2)) { open.toggle() } } label: {
        HStack(alignment: .firstTextBaseline, spacing: T.gap) {
          if let at = item.at, at > 0 { Text(StatusPill.clock(at, now: at)).font(T.micro).monospacedDigit().foregroundStyle(T.ink3).fixedSize() }
          Text(TurnSum.firstSentence(item.text ?? "")).font(T.meta).foregroundStyle(T.ink2).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
          Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(T.ink4).rotationEffect(.degrees(open ? 90 : 0))
        }
        .frame(minHeight: 30).contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityValue(open ? "offen" : "zu")
      if open { MarkdownText(text: item.text ?? "").padding(.bottom, T.gap).transition(.opacity) }
    }
    .padding(.leading, T.gap)
  }
}

private struct DeepSteps: View {
  let steps: [T3Item]
  let failed: Bool
  @State private var open = false
  var body: some View {
    VStack(alignment: .leading, spacing: T.s05) {
      TraceRow(icon: steps.contains { $0.kind != "thinking" } ? "checklist" : "brain", name: TurnSum.stepsLabel(steps), state: failed ? .bad : nil, canOpen: true, open: $open)
      if open { ForEach(steps) { StepRow(item: $0) }.transition(.opacity) }
    }
    .padding(.leading, T.gap)
  }
}
