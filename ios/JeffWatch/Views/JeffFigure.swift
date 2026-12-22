// Jeff on the watch: the real 3D figure (web/src/ui/jeffAvatar.ts) as image sequences, rendered by
// scripts/jeff-watch-frames.ts (watchOS has no web view). Each set is one of the figure's own motions (idle looks
// around and blinks, need nods with the orange hat, work keeps moving, done throws the hat once), sampled at the
// script's frame rate; identical frames are stored once. Reduce Motion: a still.
import SwiftUI
import UIKit

struct FrameSet: Decodable {
  let size: Int
  let fps: Double
  let loop: Bool
  let files: Int
  /// Which file shows at each tick.
  let seq: [Int]
}

@MainActor final class FrameBank {
  static let shared = FrameBank()
  private struct Manifest: Decodable { let sets: [String: FrameSet] }
  private let sets: [String: FrameSet]
  private var images: [String: [UIImage]] = [:]

  init() {
    let url = Bundle.main.url(forResource: "frames", withExtension: "json", subdirectory: "Frames")
    sets = url.flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode(Manifest.self, from: $0).sets } ?? [:]
  }

  func set(_ name: String) -> FrameSet? { sets[name] }

  func frames(_ name: String) -> [UIImage] {
    if let f = images[name] { return f }
    guard let s = sets[name], let dir = Bundle.main.resourceURL?.appendingPathComponent("Frames/\(name)") else { return [] }
    let f = (0..<s.files).compactMap { UIImage(contentsOfFile: dir.appendingPathComponent(String(format: "%03d.png", $0)).path) }
    images[name] = f
    return f
  }
}

struct JeffFigure: View {
  enum Mode: String { case idle, need, work, done }
  let mode: Mode
  let size: CGFloat
  @Environment(\.accessibilityReduceMotion) private var reduce
  @Environment(\.isLuminanceReduced) private var dim
  @State private var start = Date()

  /// Small figures (list head) use the small sets, big ones (Jeff fragen) the large.
  private var big: Bool { size > 48 }
  private func name(_ m: Mode) -> String { "\(m.rawValue)-\(big ? "l" : "s")" }

  var body: some View {
    let bank = FrameBank.shared
    Group {
      if reduce || dim {
        still(bank)
      } else {
        TimelineView(.animation(minimumInterval: 1.0 / (bank.set(name(mode))?.fps ?? 15))) { ctx in
          frame(bank, at: ctx.date.timeIntervalSince(start))
        }
      }
    }
    .frame(width: size, height: size)
    .onChange(of: mode) { start = Date() }
    .accessibilityHidden(true)
  }

  @ViewBuilder private func still(_ bank: FrameBank) -> some View {
    // done ends at rest; the rest stand in their first frame.
    let n = name(mode == .done ? .idle : mode)
    if let s = bank.set(n), let img = bank.frames(n)[safe: s.seq.first ?? 0] { pic(img) } else { Color.clear }
  }

  @ViewBuilder private func frame(_ bank: FrameBank, at t: TimeInterval) -> some View {
    let n = name(mode)
    if let s = bank.set(n), !s.seq.isEmpty {
      let tick = Int(t * s.fps)
      if !s.loop && tick >= s.seq.count, let idle = bank.set(name(.idle)), !idle.seq.isEmpty {
        // A one-off (done) goes on as idle.
        let i = (tick - s.seq.count) % idle.seq.count
        if let img = bank.frames(name(.idle))[safe: idle.seq[i]] { pic(img) }
      } else if let img = bank.frames(n)[safe: s.seq[tick % s.seq.count]] {
        pic(img)
      }
    } else {
      Color.clear
    }
  }

  private func pic(_ img: UIImage) -> some View {
    Image(uiImage: img).resizable().interpolation(.high).aspectRatio(contentMode: .fit)
  }
}

extension Array {
  subscript(safe i: Int) -> Element? { indices.contains(i) ? self[i] : nil }
}
