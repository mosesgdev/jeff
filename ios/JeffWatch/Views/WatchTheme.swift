// The watch is always dark: the dark values of the iPhone's tokens (ios/Jeff/Design/Theme.swift T.*, DESIGN.md),
// kept in step by hand (Theme.swift is tied to the iPhone's models and UIKit's light/dark colours).
import SwiftUI

enum W {
  /// T.ground (dark)
  static let ground = Color.black
  /// T.surface (dark): rows, cards.
  static let surface = Color(hex: "#1c1c1e")
  /// T.bubble (dark): the full text of a decision.
  static let bubble = Color(hex: "#262628")
  /// T.chip (dark): secondary buttons.
  static let chip = Color(hex: "#2c2c2e")
  /// T.ink2 (dark)
  static let ink2 = Color(hex: "#8e8e93")
  /// T.read (dark): long text.
  static let read = Color(hex: "#c7c7cc")
  /// T.stNeed (dark): "braucht dich", and the watch's orange hat.
  static let need = Color(hex: "#f0a63a")
  /// T.red (dark)
  static let red = Color(hex: "#f28482")
  /// The iPhone call's Auflegen (Views/LiveCall.swift CallButton).
  static let hangUp = Color(hex: "#d93f3f")
  /// T.stDone (dark)
  static let done = Color(hex: "#4cc38a")

  // T.s* (DESIGN.md "Spacing"): the same scale on the wrist.
  static let s05: CGFloat = 2
  static let s1: CGFloat = 4
  static let s15: CGFloat = 6
  static let s2: CGFloat = 8
  static let s3: CGFloat = 12
}

extension Color {
  init(hex: String) {
    var v: UInt64 = 0
    Scanner(string: hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))).scanHexInt64(&v)
    self.init(red: Double((v >> 16) & 0xff) / 255, green: Double((v >> 8) & 0xff) / 255, blue: Double(v & 0xff) / 255)
  }
}

/// A status word with its dot (the iPhone's StatusLabel, orange for "braucht dich").
struct StatusWord: View {
  let text: String
  var body: some View {
    HStack(spacing: W.s15) {
      Circle().fill(W.need).frame(width: 7, height: 7)
      Text(text).font(.footnote).foregroundStyle(W.need)
    }
    .accessibilityElement(children: .combine)
  }
}

/// A full-width round button: white for the main action, grey for the rest.
struct WatchButton: ButtonStyle {
  var primary = false
  var destructive = false
  func makeBody(configuration c: Configuration) -> some View {
    c.label
      .font(.body.weight(.semibold))
      .multilineTextAlignment(.center)
      .frame(maxWidth: .infinity, minHeight: 44)
      .padding(.horizontal, W.s2)
      .foregroundStyle(primary ? Color.black : destructive ? W.red : Color.white)
      .background(primary ? Color.white : W.chip, in: Capsule())
      .opacity(c.isPressed ? 0.7 : 1)
      .scaleEffect(c.isPressed ? 0.96 : 1)
      .animation(.easeOut(duration: 0.12), value: c.isPressed)
      .contentShape(Capsule())
  }
}
