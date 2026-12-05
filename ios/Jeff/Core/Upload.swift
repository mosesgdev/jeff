// A picture or file going out with a message. Pictures are made smaller (longest side 2048, JPEG) so a
// message stays light on the phone's connection; files go as they are. The server stages them in the
// Hermes session (POST /api/sessions/start and /send, field "files").
import SwiftUI
import UniformTypeIdentifiers

struct Upload: Identifiable, Hashable, Sendable {
  let id = UUID()
  let name: String
  let mime: String
  let data: Data
  var isImage: Bool { mime.hasPrefix("image/") }

  /// The JSON the server expects.
  var json: [String: any Sendable] { ["name": name, "mime": mime, "data": data.base64EncodedString()] }

  static let maxBytes = 20 * 1024 * 1024

  /// A picture from the photo library or the camera, as JPEG.
  static func image(_ raw: Data, name: String = "Foto.jpg") -> Upload? {
    guard let img = UIImage(data: raw) else { return nil }
    let side = max(img.size.width, img.size.height)
    let scale = min(1, 2048 / max(side, 1))
    let size = CGSize(width: (img.size.width * scale).rounded(), height: (img.size.height * scale).rounded())
    let out = UIGraphicsImageRenderer(size: size, format: { let f = UIGraphicsImageRendererFormat(); f.scale = 1; return f }())
      .image { _ in img.draw(in: CGRect(origin: .zero, size: size)) }
    guard let jpg = out.jpegData(compressionQuality: 0.82) else { return nil }
    return Upload(name: name, mime: "image/jpeg", data: jpg)
  }

  /// A file picked in Dateien (security-scoped).
  static func file(_ url: URL) throws -> Upload {
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    let data = try Data(contentsOf: url)
    guard data.count <= maxBytes else { throw APIError(message: "\(url.lastPathComponent) ist größer als 20 MB.") }
    let type = UTType(filenameExtension: url.pathExtension)
    if let type, type.conforms(to: .image), let img = image(data, name: url.deletingPathExtension().lastPathComponent + ".jpg") { return img }
    return Upload(name: url.lastPathComponent, mime: type?.preferredMIMEType ?? "application/octet-stream", data: data)
  }
}
