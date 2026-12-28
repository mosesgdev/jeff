// This iPhone's pairing with Jeff's server. Through the tailnet door the server wants the owner's
// Tailscale login (Tailscale sets it) and a device token. The token is traded once for the code the Mac
// app shows (Menü → iPhone koppeln), kept in the Keychain and sent as the jeff_device cookie, so every
// request carries it, plain image loads included.
import Foundation
import Security
import UIKit

enum Device {
  /// "iPhone" or "iPad": what texts call this device, and the name its presence goes by (Core/Push.swift).
  /// From the model's name, not from UIDevice: a refused request asks for it off the main thread.
  static let kind: String = {
    var u = utsname()
    uname(&u)
    let machine: String = withUnsafeBytes(of: &u.machine) { b in String(decoding: b.prefix { $0 != 0 }, as: UTF8.self) }
    let model = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] ?? machine
    return model.hasPrefix("iPad") ? "iPad" : "iPhone"
  }()
  private static let service = "dev.mosesgdev.jeff.device"
  private static let account = "token"
  private static let cookieName = "jeff_device"

  static var token: String? {
    let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                            kSecAttrAccount as String: account, kSecReturnData as String: true]
    var out: AnyObject?
    guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
    return String(data: d, encoding: .utf8)
  }

  static var paired: Bool { token != nil }

  private static func store(_ t: String?) {
    let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                               kSecAttrAccount as String: account]
    SecItemDelete(base as CFDictionary)
    guard let t else { return }
    var add = base
    add[kSecValueData as String] = Data(t.utf8)
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    SecItemAdd(add as CFDictionary, nil)
  }

  /// Puts the token cookie on the server's host (at launch and after the address changes).
  static func installCookie() {
    let storage = HTTPCookieStorage.shared
    for c in storage.cookies ?? [] where c.name == cookieName { storage.deleteCookie(c) }
    guard let t = token, let host = Server.base.host else { return }
    let props: [HTTPCookiePropertyKey: Any] = [
      .name: cookieName, .value: t, .domain: host, .path: "/",
      .secure: Server.base.scheme == "https" ? "TRUE" : "FALSE",
      .expires: Date().addingTimeInterval(10 * 365 * 86400),
    ]
    if let c = HTTPCookie(properties: props) { storage.setCookie(c) }
  }

  /// The cookie, unless it is already there (a launch by the watch or a notice: before the first call).
  static func ensureCookie() {
    guard let host = Server.base.host else { return }
    if HTTPCookieStorage.shared.cookies?.contains(where: { $0.name == cookieName && $0.domain == host }) == true { return }
    installCookie()
  }

  /// Trades the Mac's code for a token.
  static func pair(code: String) async throws {
    struct Paired: Decodable { let token: String }
    let name = await MainActor.run { UIDevice.current.name }
    let data = try await API.post("/api/devices/pair", ["code": code.trimmingCharacters(in: .whitespaces), "name": name])
    let p = try JSONDecoder().decode(Paired.self, from: data)
    store(p.token)
    installCookie()
  }

  static func unpair() {
    store(nil)
    installCookie()
  }
}
