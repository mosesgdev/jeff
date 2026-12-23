// Code blocks in an answer, with Kopieren, and for shell blocks "Ausführen" like the web's Play (chat/Rich.tsx):
// the phone has no terminal pane, so the command runs in a sheet (half height, can be pulled up) on the
// session's own machine (Core/Term.swift): Maschine · Ordner on top, the live output below, Stopp, Schließen,
// and a field for a follow-up line.
import SwiftUI

struct CodeBlock: View {
  let text: String
  let lang: String
  let selectable: Bool
  @Environment(\.termSession) private var session
  @State private var copied = false
  @State private var started = false
  @State private var run: RunRequest?
  @State private var runs = 0

  private var cmd: String? { session == nil ? nil : ShellCommand.command(lang: lang, text: text) }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: T.gapBar) {
        if !lang.isEmpty { Text(lang.lowercased()).font(.caption.monospaced()).foregroundStyle(T.ink3) }
        Spacer(minLength: 0)
        if let cmd, let session {
          Button {
            // A second tap while it starts does nothing (no double run).
            guard !started else { return }
            started = true
            runs += 1
            run = RunRequest(session: session, cmd: cmd)
            Task { try? await Task.sleep(for: .seconds(1.4)); started = false }
          } label: {
            Label(started ? "Läuft" : "Ausführen", systemImage: started ? "checkmark" : "play")
          }
          .accessibilityHint("Im Terminal der Session ausführen")
        }
        Button {
          UIPasteboard.general.string = text
          copied = true
          Task { try? await Task.sleep(for: .seconds(1.5)); copied = false }
        } label: {
          Label(copied ? "Kopiert" : "Kopieren", systemImage: copied ? "checkmark" : "doc.on.doc")
        }
      }
      .buttonStyle(.plain)
      .font(T.meta).foregroundStyle(T.ink2)
      .labelStyle(CodeLabel())
      .padding(.horizontal, T.padCtl).padding(.top, T.s2)
      ScrollView(.horizontal, showsIndicators: false) {
        Text(text).font(.system(size: 13, design: .monospaced)).foregroundStyle(T.ink).selectable(selectable).padding(T.padCardC)
      }
    }
    .background(T.field, in: RoundedRectangle(cornerRadius: 10))
    .sensoryFeedback(.impact(weight: .medium), trigger: runs)
    .sheet(item: $run) { r in
      TermSheet(request: r)
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }
  }
}

/// Icon and word close together, small icon (the web's 13 px).
private struct CodeLabel: LabelStyle {
  func makeBody(configuration: Configuration) -> some View {
    HStack(spacing: T.gapDense) {
      configuration.icon.font(.system(size: 11, weight: .semibold))
      configuration.title
    }
  }
}

struct RunRequest: Identifiable {
  let id = UUID()
  let session: String
  let cmd: String
}

struct TermSheet: View {
  let request: RunRequest
  @Environment(\.dismiss) private var dismiss
  @State private var term: TermSession
  @State private var line = ""
  @FocusState private var typing: Bool

  init(request: RunRequest) {
    self.request = request
    _term = State(initialValue: TermSession(sessionId: request.session))
  }

  private var placeLine: String {
    guard let p = term.place else { return "Terminal der Session …" }
    return [p.machine, p.cwd ?? "Arbeitsordner der Session"].joined(separator: " · ")
  }

  private var ended: String? {
    if case .ended(let why) = term.state { return why ?? "Shell beendet." }
    return nil
  }

  var body: some View {
    VStack(alignment: .leading, spacing: T.gap) {
      HStack(alignment: .center, spacing: T.gapBar) {
        VStack(alignment: .leading, spacing: T.s05) {
          Text(placeLine).font(T.meta).foregroundStyle(T.ink2).lineLimit(1).truncationMode(.middle)
          Text(request.cmd.components(separatedBy: "\n").first ?? "").font(.footnote.monospaced().weight(.semibold))
            .foregroundStyle(T.ink).lineLimit(1).truncationMode(.tail)
        }
        Spacer(minLength: T.gap)
        Button("Stopp") { term.interrupt() }
          .disabled(term.state != .open)
          .foregroundStyle(term.state == .open ? T.red : T.ink4)
        Button("Schließen") { dismiss() }.foregroundStyle(T.ink)
      }
      .font(T.ui.weight(.medium))
      .buttonStyle(.plain)

      GeometryReader { geo in
        ScrollViewReader { proxy in
          ScrollView {
            VStack(alignment: .leading, spacing: 0) {
              Text(term.output.isEmpty ? (term.state == .connecting ? "Verbinde …" : " ") : term.output)
                .font(.system(size: 12, design: .monospaced))
                .foregroundStyle(term.output.isEmpty ? T.ink3 : T.ink)
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
              if let ended { Text(ended).font(T.meta).foregroundStyle(T.ink2).padding(.top, T.s2) }
              Color.clear.frame(height: 1).id("end")
            }
            .padding(T.padCardC)
          }
          .onChange(of: term.output) { proxy.scrollTo("end", anchor: .bottom) }
          .onAppear {
            term.resize(cols: max(20, Int((geo.size.width - 20) / 7.25)), rows: max(8, Int(geo.size.height / 15)))
          }
          .onChange(of: geo.size) { _, s in term.resize(cols: max(20, Int((s.width - 20) / 7.25)), rows: max(8, Int(s.height / 15))) }
        }
      }
      .background(T.field, in: RoundedRectangle(cornerRadius: 10))

      HStack(spacing: T.gap) {
        TextField("Weitere Zeile", text: $line)
          .font(.footnote.monospaced())
          .textInputAutocapitalization(.never).autocorrectionDisabled()
          .focused($typing)
          .submitLabel(.send)
          .onSubmit(sendLine)
          .padding(.horizontal, T.padCtl).frame(height: 36)
          .background(T.field, in: Capsule())
        Button(action: sendLine) {
          Image(systemName: "arrow.up").font(.system(size: 14, weight: .semibold)).foregroundStyle(T.onInk)
            .frame(width: 32, height: 32).background(line.isEmpty ? T.ink4 : T.ink, in: Circle())
            .padding(T.s15).contentShape(Rectangle()).padding(-T.s15)
        }
        .buttonStyle(.plain)
        .disabled(line.isEmpty)
        .accessibilityLabel("Zeile senden")
      }
    }
    .padding(.horizontal, T.pad).padding(.top, T.s4).padding(.bottom, T.s3)
    .background(T.ground)
    .onAppear { term.start(request.cmd) }
    .onDisappear { term.close() }
  }

  private func sendLine() {
    let l = line
    guard !l.isEmpty else { return }
    line = ""
    term.send(l)
  }
}
