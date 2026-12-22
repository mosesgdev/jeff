// The complication's one bit (does something wait for Alex?), shared by the watch app and its widget extension.
// They share a keychain access group (both entitlements: $(AppIdentifierPrefix)dev.mosesgdev.jeff.watch; every
// App Store profile of the team allows TEAM.*), so no App Group has to be registered. Readable while the watch is
// locked (after first unlock), never synced off the device.
import Foundation
import Security

enum FaceStore {
  struct Face: Codable, Equatable, Sendable {
    var need: Bool
    /// When the iPhone read it (ms); an older word never overwrites a newer one.
    var at: Double
  }

  private static let service = "dev.mosesgdev.jeff.watch.face"
  private static let account = "face"
  /// The shared group: the team prefix comes from the entitlement the build wrote into the app (Info key
  /// JeffKeychainGroup = $(AppIdentifierPrefix)dev.mosesgdev.jeff.watch).
  static var group: String? {
    let g = Bundle.main.object(forInfoDictionaryKey: "JeffKeychainGroup") as? String ?? ""
    return g.isEmpty || g.hasPrefix("$(") || g.hasPrefix(".") ? nil : g
  }

  private static func base(_ group: String?) -> [String: Any] {
    var q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                            kSecAttrAccount as String: account, kSecAttrSynchronizable as String: false]
    if let group { q[kSecAttrAccessGroup as String] = group }
    return q
  }

  static func load() -> Face? {
    for g in [group, nil] {
      var q = base(g)
      q[kSecReturnData as String] = true
      var out: AnyObject?
      if SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data, let f = try? JSONDecoder().decode(Face.self, from: d) { return f }
      if group == nil { break }
    }
    return nil
  }

  /// Saves it when it is newer than what is there. Returns whether the bit changed (then the complication reloads).
  @discardableResult
  static func save(_ f: Face) -> Bool {
    let old = load()
    if let old, old.at > f.at { return false }
    guard let d = try? JSONEncoder().encode(f) else { return false }
    // The shared group first; without the entitlement (an unsigned Simulator build) the app's own keychain.
    for g in [group, nil] {
      SecItemDelete(base(g) as CFDictionary)
      var add = base(g)
      add[kSecValueData as String] = d
      add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
      if SecItemAdd(add as CFDictionary, nil) == errSecSuccess { break }
      if group == nil { break }
    }
    return old?.need != f.need
  }
}
