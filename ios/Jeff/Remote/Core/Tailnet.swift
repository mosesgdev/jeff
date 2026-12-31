// The Mac's screen travels over plain VNC, so the tailnet is what protects it: nothing goes out, least of all the
// password, unless the address is Tailscale's and the way there starts at this device's own Tailscale address on a tunnel
// interface. The range alone is not enough: 100.64.0.0/10 also belongs to mobile carriers.
// The route check follows DuoRemote (MIT, © 2026 Iestyn Lloyd-Wilkins). See ios/THIRD_PARTY_NOTICES.md.
import Darwin
import Foundation

enum Tailnet {
  enum Route: Equatable, Sendable {
    /// Connect to exactly this address.
    case ok(String)
    /// No Tailscale tunnel on this device.
    case off
    /// The address is not in the tailnet, or the way there does not go through the tunnel.
    case outside
    /// The name leads nowhere.
    case unknown
  }
  /// One resolved address, and the local address and interface the system would use for it.
  struct Path: Equatable, Sendable { let remote: String; let local: String?; let interface: String? }

  #if DEBUG
  /// The local RFB test server (tests, pictures): only in Debug builds.
  nonisolated(unsafe) static var loopback = UserDefaults.standard.bool(forKey: "JeffRemoteLocal")
  #endif

  /// 100.64.0.0/10 or fd7a:115c:a1e0::/48.
  static func isAddress(_ address: String) -> Bool {
    let a = String(address.prefix { $0 != "%" })
    var v4 = in_addr()
    if inet_pton(AF_INET, a, &v4) == 1 { return withUnsafeBytes(of: v4) { $0[0] == 100 && $0[1] & 0xC0 == 64 } }
    var v6 = in6_addr()
    guard inet_pton(AF_INET6, a, &v6) == 1 else { return false }
    return withUnsafeBytes(of: v6) { $0.prefix(6).elementsEqual([0xFD, 0x7A, 0x11, 0x5C, 0xA1, 0xE0]) }
  }

  static func isInside(_ p: Path) -> Bool {
    guard isAddress(p.remote), let local = p.local, isAddress(local) else { return false }
    return p.interface?.hasPrefix("utun") == true
  }

  /// Every address a name gives must be in the tailnet: a foreign network can answer a name with whatever it likes.
  static func decide(_ paths: [Path], tunnel: Bool) -> Route {
    guard tunnel else { return .off }
    guard !paths.isEmpty else { return .unknown }
    guard paths.allSatisfy(isInside) else { return .outside }
    return .ok((paths.first { !$0.remote.contains(":") } ?? paths[0]).remote)
  }

  static func route(to host: String, port: UInt16) async -> Route {
    await Task.detached(priority: .userInitiated) {
      let host = host.trimmingCharacters(in: CharacterSet(charactersIn: "[] \n\t"))
      #if DEBUG
      if loopback, host == "127.0.0.1" { return .ok(host) }
      #endif
      let names = interfaces()
      let tunnel = names.contains { $0.value.hasPrefix("utun") && isAddress($0.key) }
      return decide(tunnel ? paths(to: host, port: port, names) : [], tunnel: tunnel)
    }.value
  }

  /// The same question for the connection that really came about.
  static func allows(remote: String?, local: String?) -> Bool {
    #if DEBUG
    if loopback, remote == "127.0.0.1" { return true }
    #endif
    guard let remote, let local else { return false }
    let l = String(local.prefix { $0 != "%" })
    return isInside(Path(remote: String(remote.prefix { $0 != "%" }), local: l, interface: interfaces()[l]))
  }

  /// This device's own address in the tailnet, the only one the Mac's program listens on (screen/).
  static func own() -> String? {
    interfaces().filter { $0.value.hasPrefix("utun") && !$0.key.contains(":") && isAddress($0.key) }.keys.sorted().first
  }

  private static func paths(to host: String, port: UInt16, _ names: [String: String]) -> [Path] {
    var hints = addrinfo()
    hints.ai_family = AF_UNSPEC
    hints.ai_socktype = SOCK_STREAM
    var list: UnsafeMutablePointer<addrinfo>?
    guard getaddrinfo(host, String(port), &hints, &list) == 0, let first = list else { return [] }
    defer { freeaddrinfo(first) }
    var seen = Set<String>(), out: [Path] = []
    for i in sequence(first: first, next: { $0.pointee.ai_next }) {
      guard let a = i.pointee.ai_addr, let remote = text(a, i.pointee.ai_addrlen), seen.insert(remote).inserted else { continue }
      let local = source(toward: a, i.pointee.ai_addrlen, family: i.pointee.ai_family)
      out.append(Path(remote: remote, local: local, interface: local.flatMap { names[$0] }))
    }
    return out
  }

  /// The local address the routing table picks. A connected UDP socket sends nothing.
  private static func source(toward a: UnsafePointer<sockaddr>, _ length: socklen_t, family: Int32) -> String? {
    let fd = socket(family, SOCK_DGRAM, IPPROTO_UDP)
    guard fd >= 0 else { return nil }
    defer { close(fd) }
    guard connect(fd, a, length) == 0 else { return nil }
    var storage = sockaddr_storage()
    var size = socklen_t(MemoryLayout<sockaddr_storage>.size)
    return withUnsafeMutablePointer(to: &storage) { p in
      p.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &size) == 0 ? text($0, size) : nil }
    }
  }

  /// Local address → interface ("utun4").
  private static func interfaces() -> [String: String] {
    var head: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&head) == 0, let first = head else { return [:] }
    defer { freeifaddrs(first) }
    var out: [String: String] = [:]
    for i in sequence(first: first, next: { $0.pointee.ifa_next }) {
      guard let a = i.pointee.ifa_addr, [AF_INET, AF_INET6].contains(Int32(a.pointee.sa_family)) else { continue }
      let n = Int32(a.pointee.sa_family) == AF_INET ? MemoryLayout<sockaddr_in>.size : MemoryLayout<sockaddr_in6>.size
      if let t = text(a, socklen_t(n)) { out[t] = String(cString: i.pointee.ifa_name) }
    }
    return out
  }

  private static func text(_ a: UnsafePointer<sockaddr>, _ length: socklen_t) -> String? {
    var b = [CChar](repeating: 0, count: Int(NI_MAXHOST))
    guard getnameinfo(a, length, &b, socklen_t(b.count), nil, 0, NI_NUMERICHOST) == 0 else { return nil }
    return b.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }
  }
}
