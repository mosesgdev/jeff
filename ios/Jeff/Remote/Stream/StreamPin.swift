// What this device keeps after it was paired with "Jeff Bildschirm" on the Mac: its own key and the Mac's. In this device's keychain,
// behind Face ID or Touch ID, never synced (Core/MacLogin.swift FaceVault).
import CryptoKit
import Foundation

struct StreamPin: Sendable, CustomStringConvertible, CustomReflectable {
  let key: Curve25519.KeyAgreement.PrivateKey
  let mac: Data
  var description: String { "StreamPin(…)" }
  var customMirror: Mirror { Mirror(self, children: [:]) }
}

enum StreamPinStore {
  private static let vault = FaceVault(service: "dev.mosesgdev.jeff.mac-stream")
  static func has(_ host: String) -> Bool { vault.has(host) }
  static func save(_ p: StreamPin, for host: String) throws { try vault.save(p.key.rawRepresentation + p.mac, for: host) }
  static func load(_ host: String, _ face: FaceVault.Face = .init()) async throws -> StreamPin {
    let d = try await vault.load(host, face)
    guard d.count == 64, let k = try? Curve25519.KeyAgreement.PrivateKey(rawRepresentation: d.prefix(32)) else { throw FaceVault.Failure.gone }
    return StreamPin(key: k, mac: Data(d.suffix(32)))
  }
  static func delete(_ host: String) { vault.delete(host) }
}
