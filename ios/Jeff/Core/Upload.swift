// A picture or file going out with a message. Pictures are made smaller (longest side 2048, JPEG) so a
// message stays light on the phone's connection; they go inline (base64). Other files, any size, stream
// to mini1 first (POST /api/uploads) and go by path. The server stages them in the Hermes session
// (POST /api/sessions/start and /send, field "files").
import SwiftUI
import UniformTypeIdentifiers

struct Upload: Identifiable, Hashable, Sendable {
  let id = UUID()
  let name: String
  let mime: String
  let data: Data
  /// Where an uploaded file sits on mini1 (then `data` is empty).
  var path: String? = nil
  var size: Int? = nil
  /// The message goes out without it when attaching fails (GPT Live's still).
  var optional = false
  var isImage: Bool { mime.hasPrefix("image/") && path == nil }

  /// The JSON the server expects.
  var json: [String: any Sendable] {
    if let path { return ["name": name, "mime": mime, "path": path, "size": size ?? 0] }
    return ["name": name, "mime": mime, "data": data.base64EncodedString(), "optional": optional]
  }

  /// Pictures up to this size are shrunk and sent inline; anything bigger, and every other file, is uploaded.
  static let inlineImageBytes = 15 * 1024 * 1024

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

  /// A file picked in Dateien (security-scoped): small pictures inline, everything else streamed to mini1.
  static func file(_ url: URL) async throws -> Upload {
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    let type = UTType(filenameExtension: url.pathExtension)
    let bytes = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
    if let type, type.conforms(to: .image), bytes <= inlineImageBytes, let data = try? Data(contentsOf: url),
      let img = image(data, name: url.deletingPathExtension().lastPathComponent + ".jpg") { return img }
    let name = url.lastPathComponent
    var r = URLRequest(url: API.url("/api/uploads?name=\(name.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "datei")"))
    r.httpMethod = "POST"
    r.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
    r.timeoutInterval = 3600
    let (body, res): (Data, URLResponse)
    do { (body, res) = try await API.uploads.upload(for: r, fromFile: url) } catch {
      throw APIError(message: "\(name) ließ sich nicht hochladen.")
    }
    let code = (res as? HTTPURLResponse)?.statusCode ?? 0
    let obj = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any]
    guard (200..<300).contains(code), let path = obj?["path"] as? String else {
      throw APIError(message: obj?["error"] as? String ?? "\(name) ließ sich nicht hochladen (\(code)).")
    }
    return Upload(name: name, mime: type?.preferredMIMEType ?? "application/octet-stream", data: Data(), path: path, size: obj?["size"] as? Int ?? bytes)
  }
}
