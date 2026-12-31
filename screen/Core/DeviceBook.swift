// The devices that may see and use this Mac.
import CryptoKit
import Foundation

struct PairedDevice: Codable, Equatable, Sendable, Identifiable { let key: Data; let name: String; let since: Date; var id: Data { key } }

protocol DeviceBook: AnyObject, Sendable {
  var me: Curve25519.KeyAgreement.PrivateKey { get }
  var devices: [PairedDevice] { get }
  /// False when it could not be kept.
  func add(_ d: PairedDevice) -> Bool
  func remove(_ key: Data)
}
