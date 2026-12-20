// swift-tools-version: 5.9
// VoiceGlowKit, vendored from github.com/Jakubantalik/Libraries.dev (packages/voice-glow/ports/ios, MIT, see
// LICENSE) at 9194b0e for GPT Live's voice glow. Jeff drives it with the call's own levels (GPTLive); the
// package's microphone meter (VoiceMeter) is left out, so nothing here touches the mic or the audio session.
// One addition: VoiceGlowOptions.coreLight (override of the light theme's white wash).
import PackageDescription

let package = Package(
  name: "VoiceGlowKit",
  platforms: [.iOS(.v17), .macOS(.v14)],
  products: [.library(name: "VoiceGlowKit", targets: ["VoiceGlowKit"])],
  targets: [
    // Xcode compiles the shader into the bundle's default.metallib (build through Xcode, not plain SwiftPM).
    .target(name: "VoiceGlowKit", resources: [.process("VoiceGlowShaders.metal")])
  ]
)
