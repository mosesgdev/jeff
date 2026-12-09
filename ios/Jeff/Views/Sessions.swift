// A Bereich (its sessions, a composer that starts a new one there) and one session with its transcript.
// Sessions are private: nothing here posts to Buzz.
import PhotosUI
import SwiftUI

struct BereichView: View {
  @Environment(Store.self) private var store
  let areaId: String
  @State private var text = ""
  @State private var files: [Upload] = []
  @State private var busy = false
  @State private var error: String?
  @FocusState private var typing: Bool

  @State private var showDone = false
  @State private var showArchived = false

  var area: Area? { store.area(areaId) }
  private var all: [Session] { store.sessions.filter { $0.area == areaId } }
  /// Like the Mac's Bereich: a session another one started sits under its parent, unless it waits for Alex.
  private func nested(_ s: Session) -> Bool {
    guard let p = s.parent, let parent = store.sessions.first(where: { $0.id == p }) else { return false }
    return parent.archived != true && s.state != .waiting
  }
  var sessions: [Session] {
    all.filter { $0.archived != true && !$0.finished && !nested($0) }
      .sorted { ($0.needsYou ? 0 : $0.state == .running ? 1 : 2, -$0.updatedAt) < ($1.needsYou ? 0 : $1.state == .running ? 1 : 2, -$1.updatedAt) }
  }
  func kids(_ id: String) -> [Session] {
    store.sessions.filter { $0.parent == id && $0.archived != true && $0.state != .waiting }.sorted { $0.updatedAt > $1.updatedAt }
  }
  var done: [Session] { all.filter { $0.archived != true && $0.finished && !nested($0) }.sorted { $0.updatedAt > $1.updatedAt } }
  var archived: [Session] { all.filter { $0.archived == true }.sorted { $0.updatedAt > $1.updatedAt } }

  var body: some View {
    List {
      ForEach(sessions) { s in
        NavigationLink(value: s.id) { SessionRow(session: s) }
        ForEach(kids(s.id)) { k in
          NavigationLink(value: k.id) { SessionRow(session: k, showPreview: false).padding(.leading, 18) }
        }
      }
      if !done.isEmpty {
        Section {
          if showDone { ForEach(done.prefix(60)) { s in NavigationLink(value: s.id) { SessionRow(session: s, showPreview: false) } } }
        } header: { fold("\(done.count) erledigt", $showDone) }
      }
      if !archived.isEmpty {
        Section {
          if showArchived { ForEach(archived.prefix(60)) { s in NavigationLink(value: s.id) { SessionRow(session: s, showPreview: false) } } }
        } header: { fold("\(archived.count) archiviert", $showArchived) }
      }
      if let error { Text(error).font(T.meta).foregroundStyle(T.red) }
    }
    .overlay { if sessions.isEmpty { Text("Hier läuft gerade nichts.").font(T.ui).foregroundStyle(T.ink2) } }
    .scrollContentBackground(.hidden)
    .background(T.ground)
    .navigationTitle(area?.label ?? "Bereich")
    .safeAreaInset(edge: .bottom) {
      Composer(text: $text, placeholder: "Neue Session in \(area?.label ?? "diesem Bereich")", busy: busy, focus: $typing, files: $files) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let f = files
        busy = true; error = nil
        Task {
          do {
            let data = try await API.post("/api/sessions/start", ["area": areaId, "title": Chat.title(t, f), "prompt": t, "files": f.map(\.json)])
            store.upsert(try JSONDecoder().decode(Session.self, from: data))
            text = ""; files = []
          } catch { self.error = error.localizedDescription }
          busy = false
        }
      }
    }
  }
}

private func fold(_ title: String, _ open: Binding<Bool>) -> some View {
  Button { withAnimation(.snappy) { open.wrappedValue.toggle() } } label: {
    HStack(spacing: 6) {
      Text(title).font(.system(size: 13, weight: .semibold))
      Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).rotationEffect(.degrees(open.wrappedValue ? 90 : 0))
    }
    .foregroundStyle(T.ink2)
  }
  .buttonStyle(.plain)
  .textCase(nil)
}

struct SessionRow: View {
  @Environment(Store.self) private var store
  let session: Session
  var showArea = false
  var showPreview = true
  var body: some View {
    let area = store.area(session.area)
    let color = areaColor(area, in: store.config?.areas ?? [])
    VStack(alignment: .leading, spacing: 3) {
      HStack(alignment: .firstTextBaseline, spacing: 10) {
        Text(session.title).font(T.rowTitle).foregroundStyle(T.ink).lineLimit(1)
        Spacer(minLength: 0)
        StatusLabel(session: session)
      }
      if showPreview, let p = session.preview, !p.isEmpty {
        Text(p).font(T.meta).foregroundStyle(T.ink2).lineLimit(2)
      }
      HStack(spacing: 6) {
        if showArea { if let area { Swatch(color: color); Text(area.label) } else { Text("Jeff") }; Text("·") }
        WhoBadge(t3: session.isT3)
        Text(shortTime(session.updated)).font(T.micro).foregroundStyle(T.ink3)
      }
      .font(T.meta).foregroundStyle(T.ink2)
    }
    .padding(.vertical, 2)
  }
}

/// Who works in a session: T3 Code (a coding agent on the MacBook) or Jeff (Hermes). Neutral, never blue.
struct WhoBadge: View {
  let t3: Bool
  var body: some View {
    if t3 {
      Text("T3").font(.system(size: 11, weight: .semibold)).foregroundStyle(T.ink)
        .padding(.horizontal, 6).padding(.vertical, 1.5)
        .background(T.field, in: Capsule())
        .overlay(Capsule().stroke(T.ink3.opacity(0.35), lineWidth: 0.5))
        .accessibilityLabel("T3 Code")
    } else {
      Text("Jeff ·").foregroundStyle(T.ink3)
    }
  }
}

struct SessionView: View {
  @Environment(Store.self) private var store
  let id: String
  @State private var text = ""
  @State private var files: [Upload] = []
  @State private var busy = false
  @State private var error: String?
  @State private var lines: [ChatLine]?
  @FocusState private var typing: Bool

  var body: some View {
    if let s = store.sessions.first(where: { $0.id == id }), s.isT3 {
      T3SessionView(session: s)
        .navigationTitle(s.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .topBarTrailing) {
            Menu {
              Text(s.harnessLabel)
              if s.state == .running { Button("Anhalten") { run { try await store.stop(s) } } }
              if s.state != .done { Button("Erledigt") { run { try await store.close(s) } } }
            } label: { Image(systemName: "ellipsis") }
              .accessibilityLabel("Mehr")
          }
        }
    } else if let s = store.sessions.first(where: { $0.id == id }) {
      Transcript(lines: lines ?? [], working: busy || s.state == .running, waiting: s.state == .waiting ? s : nil, error: error) {
        VStack(alignment: .leading, spacing: 8) {
          if lines == nil, let p = s.preview, !p.isEmpty { MarkdownText(text: p) }
        }
      }
      .background(T.ground)
      .navigationTitle(s.title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          Menu {
            Text(s.harnessLabel)
            if s.state == .running { Button("Anhalten") { run { try await store.stop(s) } } }
            if s.state != .done { Button("Erledigt") { run { try await store.close(s) } } }
          } label: { Image(systemName: "ellipsis") }
            .accessibilityLabel("Mehr")
        }
      }
      .safeAreaInset(edge: .bottom) {
        Composer(text: $text, placeholder: s.state == .waiting && !s.isApproval ? "Antworten" : "Nachricht an Jeff", busy: busy, focus: $typing, files: s.isT3 ? nil : $files) {
          let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
          let f = files
          // Shown at once; the server stages the files and hands the message on meanwhile. On failure
          // the line goes and the words and files come back into the composer.
          let p = ChatLine.pending(t, f)
          lines = (lines ?? []) + [p]; text = ""; files = []
          run {
            do { try await store.send(s, t, files: f) } catch {
              lines?.removeAll { $0.id == p.id }; text = t; files = f
              throw error
            }
          }
        }
      }
      .task(id: s.stateAt) { lines = (try? await Chat.messages(id)) ?? lines }
    } else {
      Text("Diese Session gibt es nicht mehr.").font(T.ui).foregroundStyle(T.ink2)
    }
  }

  private func run(_ f: @escaping () async throws -> Void) {
    busy = true; error = nil
    Task {
      do { try await f() } catch { self.error = error.localizedDescription }
      busy = false
    }
  }
}

/// One shape everywhere: a pill with the field and a round send (DESIGN.md "Composer").
struct Composer: View {
  @Binding var text: String
  let placeholder: String
  var busy = false
  var focus: FocusState<Bool>.Binding
  /// Pictures and files for the message; nil = this composer sends text only.
  var files: Binding<[Upload]>? = nil
  /// GPT Live: talk with Jeff (only where the conversation is Jeff's own).
  var live: (() -> Void)? = nil
  let send: () -> Void

  @State private var picking = false
  @State private var photos: [PhotosPickerItem] = []
  @State private var importing = false
  @State private var camera = false
  @State private var problem: String?

  private var empty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && (files?.wrappedValue.isEmpty ?? true) }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let problem { Text(problem).font(T.meta).foregroundStyle(T.red).padding(.horizontal, 6) }
      if let files, !files.wrappedValue.isEmpty {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 8) {
            ForEach(files.wrappedValue) { f in Chip(upload: f) { files.wrappedValue.removeAll { $0.id == f.id } } }
          }
          .padding(.top, 4)
        }
      }
      HStack(spacing: 8) {
        if files != nil {
          Menu {
            Button { picking = true } label: { Label("Fotos", systemImage: "photo.on.rectangle") }
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
              Button { camera = true } label: { Label("Kamera", systemImage: "camera") }
            }
            Button { importing = true } label: { Label("Datei", systemImage: "doc") }
          } label: {
            Image(systemName: "plus").font(.system(size: 15, weight: .semibold))
              .frame(width: 30, height: 30)
              .background(T.field, in: Circle())
              .foregroundStyle(T.ink)
          }
          .accessibilityLabel("Anhang")
        }
        TextField(placeholder, text: $text, axis: .vertical)
          .lineLimit(1...5)
          .focused(focus)
          .font(T.ui)
        if let live, empty {
          Button(action: live) {
            Image(systemName: "waveform").font(.system(size: 14, weight: .semibold))
              .frame(width: 30, height: 30)
              .background(T.field, in: Circle())
              .foregroundStyle(T.ink)
          }
          .accessibilityLabel("GPT Live: mit Jeff sprechen")
        }
        Button(action: send) {
          Image(systemName: "arrow.up").font(.system(size: 14, weight: .semibold))
            .frame(width: 30, height: 30)
            .background(T.ink, in: Circle())
            .foregroundStyle(T.stage)
        }
        .disabled(busy || empty)
        .accessibilityLabel("Senden")
      }
    }
    .padding(.leading, files != nil ? 6 : 16).padding(.trailing, 6).padding(.vertical, 6)
    .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 22))
    .padding(.horizontal, 12).padding(.bottom, 8)
    .photosPicker(isPresented: $picking, selection: $photos, maxSelectionCount: 20, matching: .images)
    .onChange(of: photos) {
      let items = photos
      photos = []
      Task {
        for item in items {
          if let raw = try? await item.loadTransferable(type: Data.self), let u = Upload.image(raw) { add(u) }
          else { problem = "Ein Foto ließ sich nicht laden." }
        }
      }
    }
    .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { r in
      problem = nil
      switch r {
      case .success(let urls):
        Task {
          for url in urls {
            do { add(try await Upload.file(url)) } catch { problem = error.localizedDescription }
          }
        }
      case .failure(let e): problem = e.localizedDescription
      }
    }
    .fullScreenCover(isPresented: $camera) {
      CameraPicker { raw in if let raw, let u = Upload.image(raw) { add(u) } }.ignoresSafeArea()
    }
  }

  private func add(_ u: Upload) {
    guard let files else { return }
    if files.wrappedValue.count >= 20 { problem = "Höchstens 20 Anhänge."; return }
    problem = nil
    files.wrappedValue.append(u)
  }

  /// One attachment in the composer: a thumbnail for a picture, the name for a file; × removes it.
  struct Chip: View {
    let upload: Upload
    let remove: () -> Void
    var body: some View {
      ZStack(alignment: .topTrailing) {
        Group {
          if upload.isImage, let img = UIImage(data: upload.data) {
            Image(uiImage: img).resizable().scaledToFill().frame(width: 56, height: 56).clipShape(RoundedRectangle(cornerRadius: 12))
          } else {
            HStack(spacing: 6) {
              Image(systemName: "doc").foregroundStyle(T.ink2)
              Text(upload.name).font(T.meta).foregroundStyle(T.ink).lineLimit(1).frame(maxWidth: 140, alignment: .leading)
            }
            .padding(.horizontal, 10).frame(height: 56)
            .background(T.field, in: RoundedRectangle(cornerRadius: 12))
          }
        }
        .padding(6)
        Button(action: remove) {
          Image(systemName: "xmark").font(.system(size: 9, weight: .bold)).foregroundStyle(.white)
            .frame(width: 20, height: 20).background(T.ink, in: Circle())
        }
        .accessibilityLabel("\(upload.name) entfernen")
      }
    }
  }
}

/// The camera, as UIKit offers it.
struct CameraPicker: UIViewControllerRepresentable {
  let done: (Data?) -> Void
  func makeUIViewController(context: Context) -> UIImagePickerController {
    let c = UIImagePickerController()
    c.sourceType = .camera
    c.delegate = context.coordinator
    return c
  }
  func updateUIViewController(_ c: UIImagePickerController, context: Context) {}
  func makeCoordinator() -> Coordinator { Coordinator(done: done) }
  final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    let done: (Data?) -> Void
    init(done: @escaping (Data?) -> Void) { self.done = done }
    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
      done((info[.originalImage] as? UIImage)?.jpegData(compressionQuality: 0.9))
      picker.dismiss(animated: true)
    }
    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { done(nil); picker.dismiss(animated: true) }
  }
}
