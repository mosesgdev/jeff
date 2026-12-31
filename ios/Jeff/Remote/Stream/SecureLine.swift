// One encrypted connection, the same on both ends: the handshake, then records of "length, sealed message". Nothing here is logged.
import CryptoKit
import Foundation
import Network

final class SecureLine: @unchecked Sendable {
  enum Fault: Error { case lost, broken }
  let connection: NWConnection
  private let starts: Bool, mostIn: Int, mostOut: Int
  private let lock = NSLock()
  private var out = NoiseCipher()
  // The reading task's own.
  private var into = NoiseCipher(), buffer = Data(), read = 0
  private(set) var transcript = Data()
  /// When bytes last came in, and how many so far.
  private var heard = ProcessInfo.processInfo.systemUptime, count = 0
  var lastHeard: TimeInterval { lock.withLock { heard } }
  var received: Int { lock.withLock { count } }

  /// The device starts, the Mac answers.
  init(_ c: NWConnection, starts: Bool) {
    connection = c; self.starts = starts
    mostIn = starts ? StreamWire.mostFromMac : StreamWire.mostFromDevice
    mostOut = starts ? StreamWire.mostFromDevice : StreamWire.mostFromMac
  }

  static func tcp() -> NWParameters {
    let t = NWProtocolTCP.Options()
    t.noDelay = true; t.enableKeepalive = true
    t.keepaliveIdle = 10; t.keepaliveInterval = 5; t.keepaliveCount = 3
    let p = NWParameters(tls: nil, tcp: t)
    p.preferNoProxies = true
    return p
  }

  /// The other side's long-lived key, proven. Whether it is a known one is the caller's to say.
  func greet(_ me: NoiseXX.Private) async throws -> Data {
    var n = NoiseXX(starts: starts, me: me, prologue: StreamWire.prologue)
    for step in 0..<3 {
      if (step % 2 == 0) == starts {
        let m = try n.write()
        var d = Data(); d.appendUInt16BE(UInt16(m.count)); try await post(d + m)
      } else {
        let size = Int(try await take(2).uint16BE(at: 0))
        guard size <= 256 else { throw Fault.broken }
        guard try n.read(await take(size)).isEmpty else { throw Fault.broken }
      }
    }
    let k = try n.split()
    lock.withLock { out = k.out }
    into = k.in; transcript = n.transcript
    guard let them = n.them else { throw Fault.broken }
    return them.rawRepresentation
  }

  /// In the order of the calls. Returns at once; `sent` is told when the system took it.
  func send(_ m: Data, sent: (@Sendable () -> Void)? = nil) {
    lock.withLock {
      guard m.count + 16 <= mostOut, let sealed = try? out.seal(m) else { return connection.cancel() }
      var d = Data(capacity: sealed.count + 4)
      d.appendUInt32BE(UInt32(sealed.count)); d.append(sealed)
      connection.send(content: d, completion: .contentProcessed { _ in sent?() })
    }
  }

  func next() async throws -> Data {
    let n = Int(try await take(4).uint32BE(at: 0))
    guard n >= 17, n <= mostIn else { throw Fault.broken }
    return try into.open(await take(n))
  }

  private func post(_ d: Data) async throws {
    try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
      connection.send(content: d, completion: .contentProcessed { e in if e == nil { c.resume() } else { c.resume(throwing: Fault.lost) } })
    }
  }

  /// Memory grows with what really arrived, never with what was announced.
  private func take(_ n: Int) async throws -> Data {
    while buffer.count - read < n {
      if read > 0 { buffer.removeSubrange(buffer.startIndex..<(buffer.startIndex + read)); read = 0 }
      try Task.checkCancellation()
      let d: Data = try await withCheckedThrowingContinuation { c in
        connection.receive(minimumIncompleteLength: 1, maximumLength: 262_144) { d, _, _, _ in
          if let d, !d.isEmpty { c.resume(returning: d) } else { c.resume(throwing: Fault.lost) }
        }
      }
      lock.withLock { heard = ProcessInfo.processInfo.systemUptime; count += d.count }
      buffer.append(d)
    }
    let from = buffer.startIndex + read
    read += n
    return Data(buffer[from..<(from + n)])
  }
}
