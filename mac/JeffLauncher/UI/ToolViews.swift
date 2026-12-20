// The launcher's tools: the calculator row, quick actions on selected text (the list and Jeff's preview), and the
// picked colour. Same card, rows, columns and tokens as the rest of the panel (DESIGN.md "Mac-Launcher").
import SwiftUI

/// The calculator's answer as the top row: the result large, what it came from quiet under it.
struct CalcRow: View {
  let result: Calc.Result
  let on: Bool
  var body: some View {
    HStack(spacing: 10) {
      Image(systemName: "equal").font(.system(size: 14, weight: .semibold)).foregroundStyle(M.ink2)
        .frame(width: M.markSlot, height: M.markSlot)
      VStack(alignment: .leading, spacing: 2) {
        Text(result.display)
          .font(.system(size: 24, weight: .semibold).monospacedDigit())
          .foregroundStyle(result.value.isNaN ? M.muted : M.ink)
          .lineLimit(1).minimumScaleFactor(0.6)
          .textSelection(.enabled)
        if let note = result.note {
          Text(note).font(M.meta.monospacedDigit()).foregroundStyle(M.muted).lineLimit(1)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .padding(.horizontal, 8)
    .frame(height: result.note == nil ? 56 : 66)
    .background(on ? M.sel : .clear, in: RoundedRectangle(cornerRadius: M.rowRadius, style: .continuous))
    .accessibilityElement(children: .combine)
    .accessibilityLabel("Ergebnis \(result.display)")
  }
}

/// Quick actions: the selected text quiet on top, then what Jeff can do with it (typing filters, or is an
/// instruction of its own). Without Accessibility or without a selection: why, and what to do.
struct ActionsScreen: View {
  let launcher: Launcher
  var body: some View {
    VStack(spacing: 0) {
      if let job = launcher.textJob {
        SelectedText(text: job.original)
        RowList(launcher: launcher) { i, _ in if i == 0 { SectionLabel(text: "\(launcher.jeff.agent) soll …") } }
      } else if !launcher.trusted {
        AccessHint()
      } else {
        Empty(text: "Kein Text markiert. Markiere Text in einer App und drück \(Shortcuts.get(.textActions).label).")
      }
    }
  }
}

/// The selection, three lines at most, as a quote.
struct SelectedText: View {
  let text: String
  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      Image(systemName: "text.quote").font(.system(size: 12, weight: .medium)).foregroundStyle(M.ink2).frame(width: M.markSlot, height: 18)
      Text(text).font(M.body).foregroundStyle(M.ink2).lineLimit(3).truncationMode(.tail)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    .padding(.horizontal, M.inset)
    .padding(.vertical, 12)
    .overlay(alignment: .bottom) { Rectangle().fill(M.hair).frame(height: 1) }
  }
}

/// Jeff's new text before it replaces anything: what it was (quiet), what it becomes (ink, as it streams).
struct ActionResultView: View {
  let launcher: Launcher
  @State private var height: CGFloat = 0
  var body: some View {
    let job = launcher.textJob
    let text = launcher.newText
    ScrollView {
      VStack(alignment: .leading, spacing: 12) {
        if let job {
          HStack(spacing: 6) {
            Image(systemName: job.action.symbol).font(.system(size: 11, weight: .semibold))
            Text(job.action.title).font(M.label)
          }
          .foregroundStyle(M.muted)
          Text(job.original).font(M.body).foregroundStyle(M.muted).lineLimit(4).strikethrough(!text.isEmpty && !launcher.textRunning, color: M.ink3.opacity(0.5))
            .fixedSize(horizontal: false, vertical: true)
        }
        Rectangle().fill(M.hair).frame(height: 1)
        HStack(alignment: .top, spacing: 10) {
          JeffStill(size: 22).frame(width: M.markSlot).padding(.top, -3)
          VStack(alignment: .leading, spacing: 8) {
            if !text.isEmpty {
              Text(text).font(.system(size: 14)).foregroundStyle(M.ink).lineSpacing(3).textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
                .transition(.opacity.combined(with: .offset(y: 4)))
            }
            if launcher.textRunning {
              Spinner(size: 11, label: launcher.jeff.activity[launcher.st.session ?? ""] ?? (text.isEmpty ? "denkt nach" : "schreibt"))
            }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
      }
      .padding(M.inset)
      .animation(.easeOut(duration: 0.18), value: text.isEmpty)
      .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
    }
    .scrollIndicators(.automatic)
    .frame(height: min(max(height, 90), 430))
  }
}

/// The picked colour: a large swatch, then Hex, RGB and HSL as rows (↵ copies the selected one).
struct ColorScreen: View {
  let launcher: Launcher
  var body: some View {
    VStack(spacing: 0) {
      if let c = launcher.picked {
        HStack(spacing: 14) {
          RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Color(nsColor: c.nsColor)).frame(width: 64, height: 64)
            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(M.outline))
          VStack(alignment: .leading, spacing: 3) {
            Text(c.hex.uppercased()).font(.system(size: 20, weight: .semibold, design: .monospaced)).foregroundStyle(M.ink).textSelection(.enabled)
            Text("Auch in der Zwischenablage-Historie.").font(M.meta).foregroundStyle(M.muted)
          }
          Spacer()
        }
        .padding(M.inset)
        .overlay(alignment: .bottom) { Rectangle().fill(M.hair).frame(height: 1) }
        RowList(launcher: launcher) { _, _ in EmptyView() }
      } else {
        Empty(text: "Noch keine Farbe aufgenommen. \(Shortcuts.get(.colorPicker).label) holt die Pipette.")
      }
    }
  }
}
