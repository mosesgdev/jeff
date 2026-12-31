// This Mac's own key and the devices he paired, in his login keychain. Only this program, by its signature, reads the item without
// asking. Nothing else is stored about a device than its key, its name and the day.
import CryptoKit
import Foundation
import Security

final class PairedDevices: DeviceBook, @unchecked Sendable {
  private struct Book: Codable { var me: Data; var devices: [PairedDevice] }
  private let lock = NSLock()
  private var book: Book
  let me: Curve25519.KeyAgreement.PrivateKey
  private static var item: [String: Any] { [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "dev.mosesgdev.jeff.screen", kSecAttrAccount as String: "Kopplungen"] }

  /// Nil when the keychain refuses: then nobody gets in, rather than a new key quietly taking the old one's place.
  init?() {
    var q = Self.item, out: AnyObject?
    q[kSecReturnData as String] = true
    switch SecItemCopyMatching(q as CFDictionary, &out) {
    case errSecSuccess:
      guard let d = out as? Data, let b = try? JSONDecoder().decode(Book.self, from: d), let k = try? Curve25519.KeyAgreement.PrivateKey(rawRepresentation: b.me) else { return nil }
      book = b; me = k
    case errSecItemNotFound:
      me = Curve25519.KeyAgreement.PrivateKey(); book = Book(me: me.rawRepresentation, devices: [])
      var add = Self.item
      guard let d = try? JSONEncoder().encode(book) else { return nil }
      add[kSecValueData as String] = d
      add[kSecAttrLabel as String] = "Jeff Bildschirm: Kopplungen"
      guard SecItemAdd(add as CFDictionary, nil) == errSecSuccess else { return nil }
    default: return nil
    }
  }

  var devices: [PairedDevice] { lock.withLock { book.devices } }
  func add(_ d: PairedDevice) -> Bool { change { $0.removeAll { $0.key == d.key }; $0.append(d) } }
  func remove(_ key: Data) { _ = change { $0.removeAll { $0.key == key } } }

  private func change(_ act: (inout [PairedDevice]) -> Void) -> Bool {
    lock.withLock {
      var b = book
      act(&b.devices)
      let less = b.devices.count < book.devices.count
      guard let d = try? JSONEncoder().encode(b) else { return false }
      let ok = SecItemUpdate(Self.item as CFDictionary, [kSecValueData as String: d] as CFDictionary) == errSecSuccess
      // A device he removed is out at once, even if the keychain does not answer.
      if ok || less { book = b }
      return ok
    }
  }
}
