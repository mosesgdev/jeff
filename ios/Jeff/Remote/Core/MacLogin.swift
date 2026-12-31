// The Mac's user name and password. Only kept when Alex asks for it: in this device's keychain (never synced, never in a
// backup for another device), readable only after Face ID or Touch ID, and gone when the enrolled face or finger changes.
import Foundation
import LocalAuthentication
import Security

struct MacLogin: Equatable, Sendable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
  let user: String
  let password: String
  // Whatever prints or dumps it (a log, an assertion, a crash report) sees no secret.
  var description: String { "MacLogin(…)" }
  var debugDescription: String { description }
  var customMirror: Mirror { Mirror(self, children: [:]) }

  /// What the Mac's sign-in can take (Core/AppleRSAAuthentication.swift).
  var fits: Bool { user.utf8.count <= AppleRSAAuthentication.maximumBytes && password.utf8.count <= AppleRSAAuthentication.maximumBytes }
}

/// One secret per address in this device's keychain, behind Face ID or Touch ID.
struct FaceVault: Sendable {
  enum Failure: Error { case unavailable, cancelled, gone }
  let service: String

  private func query(_ host: String) -> [String: Any] {
    [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: host,
     kSecAttrSynchronizable as String: false]
  }

  /// Whether something is kept for this address, without asking for a face.
  func has(_ host: String) -> Bool {
    let quiet = LAContext()
    quiet.interactionNotAllowed = true
    var q = query(host)
    q[kSecUseAuthenticationContext as String] = quiet
    q[kSecReturnAttributes as String] = true
    let s = SecItemCopyMatching(q as CFDictionary, nil)
    return s == errSecSuccess || s == errSecInteractionNotAllowed
  }

  func save(_ secret: Data, for host: String) throws {
    guard let lock = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .biometryCurrentSet, nil) else { throw Failure.unavailable }
    delete(host)
    var add = query(host)
    add[kSecAttrAccessControl as String] = lock
    add[kSecValueData as String] = secret
    guard SecItemAdd(add as CFDictionary, nil) == errSecSuccess else { throw Failure.unavailable }
  }

  /// One look at the device for everything read with the same `Face`.
  final class Face: @unchecked Sendable {
    fileprivate let ask = LAContext()
    init() {
      ask.localizedReason = "Beim Mac anmelden"
      // No way round over the device's code.
      ask.localizedFallbackTitle = ""
    }
  }

  /// Asks for Face ID or Touch ID; the keychain, not the app, decides.
  func load(_ host: String, _ face: Face = Face()) async throws -> Data {
    try await Task.detached(priority: .userInitiated) {
      var q = query(host)
      q[kSecUseAuthenticationContext as String] = face.ask
      q[kSecReturnData as String] = true
      var out: AnyObject?
      switch SecItemCopyMatching(q as CFDictionary, &out) {
      case errSecSuccess:
        guard let d = out as? Data else { throw Failure.gone }
        return d
      case errSecItemNotFound: throw Failure.gone
      case errSecUserCanceled: throw Failure.cancelled
      default: throw Failure.unavailable
      }
    }.value
  }

  func delete(_ host: String) { SecItemDelete(query(host) as CFDictionary) }

  /// Whether this device can keep anything here at all.
  static var works: Bool { LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) }
}

enum MacLoginStore {
  private static let vault = FaceVault(service: "dev.mosesgdev.jeff.mac-screen")
  static func has(_ host: String) -> Bool { vault.has(host) }
  static func save(_ login: MacLogin, for host: String) throws { try vault.save(JSONEncoder().encode([login.user, login.password]), for: host) }
  static func load(_ host: String, _ face: FaceVault.Face = .init()) async throws -> MacLogin {
    let d = try await vault.load(host, face)
    guard let v = try? JSONDecoder().decode([String].self, from: d), v.count == 2 else { throw FaceVault.Failure.gone }
    return MacLogin(user: v[0], password: v[1])
  }
  static func delete(_ host: String) { vault.delete(host) }
}
