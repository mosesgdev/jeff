// The Buzz-like chrome every view shares (DESIGN.md "iPhone"): no navigation bar, floating round glass
// buttons, a large title in overviews, a centred avatar with a glass title pill in chats, plain 44pt rows,
// the day line with its calendar glyph and the long-press action sheet. Values come from Theme.swift.
import SwiftUI
import UIKit

// MARK: - Round buttons

/// A 44pt round glass button face (use as a Button or Menu label).
struct RoundIcon: View {
  let icon: String
  var body: some View {
    Image(systemName: icon)
      .font(.system(size: 17, weight: .semibold))
      .foregroundStyle(T.ink)
      .frame(width: T.round, height: T.round)
      .glassEffect(.regular.interactive(), in: Circle())
      .contentShape(Circle())
  }
}

struct RoundButton: View {
  let icon: String
  let label: String
  let action: () -> Void
  var body: some View {
    Button(action: action) { RoundIcon(icon: icon) }
      .buttonStyle(.plain)
      .accessibilityLabel(label)
  }
}

/// The way one level up: a round chevron that pops the navigation stack.
struct BackButton: View {
  @Environment(\.dismiss) private var dismiss
  var body: some View { RoundButton(icon: "chevron.left", label: "Zurück") { dismiss() }.windowButtons() }
}

// MARK: - Top fade

/// Content scrolls under the floating header: solid ground behind the buttons and the title pill, then a
/// short fade with a light blur, so text under the head never stays readable enough to compete with it.
struct TopFade: View {
  var height: CGFloat
  /// The part (from the top) that is fully covered.
  var solid: CGFloat = 0.62
  /// Off by default: on a black ground the material reads as a grey band, and the solid part already hides text.
  var blur = false
  var body: some View {
    ZStack {
      if blur {
        Rectangle().fill(.ultraThinMaterial)
          .mask(LinearGradient(stops: [.init(color: .black, location: 0), .init(color: .black, location: solid), .init(color: .clear, location: 1)], startPoint: .top, endPoint: .bottom))
      }
      // The ground colour itself, faded by a mask (a gradient of the dynamic colour with opacity rendered see-through).
      Rectangle().fill(T.ground)
        .mask(LinearGradient(stops: [.init(color: .black, location: 0), .init(color: .black, location: solid), .init(color: .clear, location: 1)], startPoint: .top, endPoint: .bottom))
    }
    .frame(height: height)
    .allowsHitTesting(false)
  }
}

/// The ground behind a floating head (overview bar, the app frame's head): solid exactly behind it, then a short fade
/// of `T.headFade` below. With `.headInset()` on the content, nothing rests under the fade unscrolled; only what scrolls
/// passes under it. (The old fades reached 26 to 48 pt into the content and washed out the large titles, the dash line
/// and the project's back button at rest.)
struct HeadGround: View {
  var body: some View {
    Rectangle().fill(T.ground).ignoresSafeArea(edges: .top)
      .overlay(alignment: .bottom) {
        Rectangle().fill(T.ground)
          .mask(LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom))
          .frame(height: T.headFade)
          .offset(y: T.headFade)
      }
      .allowsHitTesting(false)
  }
}

// MARK: - Overview

/// The overview's floating top row: round buttons left and right, no bar. The large title scrolls with the list.
struct OverviewBar<Leading: View, Trailing: View>: View {
  @ViewBuilder var leading: Leading
  @ViewBuilder var trailing: Trailing
  var body: some View {
    HStack(spacing: T.gapBar) {
      leading
      Spacer(minLength: 0)
      trailing
    }
    .frame(height: T.round)
    .padding(.horizontal, T.pad)
    .padding(.top, T.s1).padding(.bottom, T.s15)
    .background { HeadGround() }
  }
}

extension View {
  /// A floating head on top of a page: the content starts below it and its fade.
  func overviewHead<H: View>(@ViewBuilder _ head: () -> H) -> some View {
    safeAreaInset(edge: .top, spacing: T.headFade) { head() }
  }
}

extension OverviewBar where Leading == EmptyView {
  init(@ViewBuilder trailing: () -> Trailing) { self.leading = EmptyView(); self.trailing = trailing() }
}

/// 34pt bold, left-aligned under the floating buttons.
struct LargeTitle: View {
  let text: String
  var body: some View {
    Text(text).font(T.largeTitle).foregroundStyle(T.ink)
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.leading, T.inset).padding(.bottom, T.s2)
      .accessibilityAddTraits(.isHeader)
  }
}

/// A section heading in an overview (17 semibold), indented like the rows' icons.
struct SectionTitle: View {
  let text: String
  var body: some View {
    Text(text).font(T.section).foregroundStyle(T.ink)
      .rowInset().padding(.top, T.gapSec).padding(.bottom, T.s1)
      .accessibilityAddTraits(.isHeader)
  }
}

/// A section heading that folds its rows ("3 erledigt ›").
struct FoldTitle: View {
  let text: String
  @Binding var open: Bool
  var body: some View {
    Button { withAnimation(.snappy) { open.toggle() } } label: {
      HStack(spacing: T.gapIcon) {
        Text(text).font(T.section)
        Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(T.ink2)
          .rotationEffect(.degrees(open ? 90 : 0))
      }
      .foregroundStyle(T.ink)
      .rowInset().padding(.top, T.gapSec).padding(.bottom, T.s1)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityValue(open ? "offen" : "zu")
  }
}

/// One overview row: a fixed icon column, the name in 17pt, no background, no chevron, no separator.
/// `strong` (unread, waits, works) is semibold ink; a quiet row is regular and dimmed. Who works in it (Jeff, T3) is
/// the icon and only the icon: never again as a badge or in the subtitle (DESIGN.md §12 "Zeilen").
struct PlainRow<Icon: View, Trailing: View>: View {
  let title: String
  var subtitle: String? = nil
  var strong = false
  /// A quiet chip before the subtitle (a session's project).
  var tag: String? = nil
  /// A small grey mark before the title (a side question's "btw"; never the runner, the icon is that).
  var badge: String? = nil
  /// A session that started as a call: the phone before its title.
  var call = false
  @ViewBuilder var icon: Icon
  @ViewBuilder var trailing: Trailing
  @Environment(\.dynamicTypeSize) private var dynamicType
  var body: some View {
    let sub = subtitle.flatMap { $0.isEmpty ? nil : $0 }
    let big = dynamicType.isAccessibilitySize
    Group {
      if big {
        // Accessibility sizes: the state goes under the text, so the title has the full width (up to three lines).
        HStack(alignment: .top, spacing: T.gapBar) {
          icon.frame(width: 24, height: 24).treeAnchor().padding(.top, T.s1)
          VStack(alignment: .leading, spacing: T.gapDense) {
            texts(sub, big: true)
            trailing
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, T.s2)
      } else {
        HStack(spacing: T.gapBar) {
          icon.frame(width: 24, height: 24).treeAnchor()
          texts(sub, big: false)
          // The text takes all the width up to the status: first (a Spacer beside it halved what was left and cut
          // the title to its first word) and without a Spacer at all (it added the stack's spacing twice).
          .frame(maxWidth: .infinity, alignment: .leading)
          .layoutPriority(1)
          trailing
        }
        .padding(.vertical, sub == nil && tag == nil ? 0 : T.s05)
      }
    }
    .rowInset()
    .frame(minHeight: T.rowHeight)
    .contentShape(Rectangle())
  }

  private func texts(_ sub: String?, big: Bool) -> some View {
    VStack(alignment: .leading, spacing: T.s05) {
      HStack(spacing: T.gapIcon) {
        if let badge { MiniTag(text: badge) }
        if call { CallMark() }
        Text(title).font(.body.weight(strong ? .semibold : .regular)).foregroundStyle(strong ? T.ink : T.read)
          .lineLimit(big ? 3 : 1)
      }
      if tag != nil || sub != nil {
        HStack(spacing: T.gapIcon) {
          if let tag { ProjectChip(name: tag).layoutPriority(1) }
          if let sub { Text(sub).font(T.meta).foregroundStyle(T.ink2).lineLimit(big ? 2 : 1) }
        }
      }
    }
  }
}

extension PlainRow where Trailing == EmptyView {
  init(title: String, subtitle: String? = nil, strong: Bool = false, @ViewBuilder icon: () -> Icon) {
    self.title = title; self.subtitle = subtitle; self.strong = strong; self.icon = icon(); self.trailing = EmptyView()
  }
}

/// A small grey tag before a name: a side question's "btw", a bot's "Bot". Neutral, never blue; the one shape for both.
struct MiniTag: View {
  let text: String
  var body: some View {
    Text(text).font(T.tag).foregroundStyle(T.ink2)
      .padding(.horizontal, T.s15).padding(.vertical, T.s05)
      .background(T.chip, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
      .accessibilityLabel(text == "btw" ? "Nebenfrage" : text)
  }
}

/// A session that started as a call with Jeff (Session.call): the quiet phone before its title, the same in every list
/// and in the session's head (web CallMark, DESIGN.md "Anruf-Zeichen"). The state stays the stronger sign.
struct CallMark: View {
  var body: some View {
    Image(systemName: "phone").font(.footnote).foregroundStyle(T.ink2).accessibilityLabel("Anruf")
  }
}

/// Who works in a session, as its mark: T3's logo or Jeff's face. The one way a row says its runner.
struct RunnerMark: View {
  let t3: Bool
  var size: CGFloat = 24
  var body: some View {
    Group { if t3 { T3Logo(size: size - 2) } else { JeffFace(size: size + 2) } }
      .frame(width: size, height: size)
      .accessibilityElement()
      .accessibilityLabel(t3 ? "T3 Code" : "Jeff")
  }
}

/// A project as a quiet chip (folder and name), neutral, never blue.
struct ProjectChip: View {
  let name: String
  var body: some View {
    HStack(spacing: T.gapDense) {
      Image(systemName: "folder").font(.system(size: 9, weight: .semibold))
      Text(name).lineLimit(1)
    }
    .font(.caption.weight(.medium))
    .foregroundStyle(T.ink2)
    .padding(.horizontal, T.s15).padding(.vertical, T.s05)
    .background(T.chip, in: Capsule())
    // As wide as its name, at most 160 pt (it took 190 pt whatever the name and squeezed the line beside it).
    .frame(maxWidth: 160, alignment: .leading)
    .fixedSize(horizontal: true, vertical: false)
    .accessibilityLabel("Projekt \(name)")
  }
}

/// A monochrome 20pt row icon (SF Symbol).
struct RowSymbol: View {
  let name: String
  var body: some View { Image(systemName: name).font(.system(size: 19, weight: .regular)).foregroundStyle(T.ink) }
}

/// "→ Alle anzeigen" at the end of a section.
struct SeeAllRow: View {
  let title: String
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      PlainRow(title: title) { RowSymbol(name: "arrow.right") }
    }
    .buttonStyle(.plain)
  }
}

/// A search field on the ground (where the bar's search would sit).
struct SearchField: View {
  let prompt: String
  @Binding var text: String
  /// Another key or button puts the cursor in (iPad: Cmd-F).
  var focus: FocusState<Bool>.Binding? = nil
  var submit: (() -> Void)? = nil
  @FocusState private var own: Bool
  var body: some View {
    HStack(spacing: T.gap) {
      Image(systemName: "magnifyingglass").foregroundStyle(T.ink2)
      TextField(prompt, text: $text)
        .focused(focus ?? $own)
        .submitLabel(.search)
        .onSubmit { submit?() }
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .tint(T.ink)
      if !text.isEmpty {
        Button { text = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(T.ink2) }
          .buttonStyle(.plain).accessibilityLabel("Suche leeren")
      }
    }
    .font(T.body)
    .padding(.horizontal, T.padCtl).frame(height: 40)
    .background(T.surface, in: Capsule())
    .padding(.bottom, T.s3)
  }
}

/// Every empty state of the app (DESIGN.md §12 "Leerzustände"): one short line, "Keine <Dinge>." (or "Lädt …"), quiet,
/// on the content edge under its heading; `center` on a screen that is empty as a whole (a chat, a week).
struct EmptyLine: View {
  let text: String
  var center = false
  var body: some View {
    let line = Text(text).font(T.ui).foregroundStyle(T.ink2)
    if center { line.multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.vertical, T.s8) }
    else { line.multilineTextAlignment(.leading).rowInset().padding(.vertical, T.s15) }
  }
}

/// "Erledigt" / "„X“ abgeschlossen" with Rückgängig, at the foot of a page (8 seconds; the caller times it).
struct UndoToast: View {
  let icon: String
  let text: String
  let undo: () -> Void
  var body: some View {
    HStack(spacing: T.gapBar) {
      Image(systemName: icon).font(.footnote.weight(.semibold))
      Text(text).font(T.toast).lineLimit(2)
      Spacer(minLength: T.gap)
      Button(action: undo) { Text("Rückgängig").font(T.toast.weight(.semibold)).frame(minHeight: T.round).contentShape(Rectangle()) }
    }
    .foregroundStyle(T.onInk)
    .padding(.horizontal, T.pad).frame(minHeight: 46)
    .background(T.ink, in: Capsule())
    .padding(.horizontal, T.pad).padding(.bottom, T.s3)
    .transition(.move(edge: .bottom).combined(with: .opacity))
  }
}

// MARK: - Chat header

/// A chat's floating head: round back button, the avatar centred with a glass title pill over its foot
/// (or a two-line pill without avatar, as in a thread), an optional round action on the right.
struct ChatHeader<Trailing: View>: View {
  let title: String
  var subtitle: String? = nil
  var avatar: AnyView? = nil
  /// false for a figure that stands free (the live Jeff): no round crop, no ring, and it takes touches.
  var avatarRound = true
  /// The session's state as quiet text after the subtitle (StatusLabel quiet).
  var status: AnyView? = nil
  /// The session these belong to: its running servers and watchers show as badges under the pill (ServerBadges).
  var session: Session? = nil
  /// A tap on the pill: the way to the session's coordinator or project (Views/Wege.swift), and its words.
  var onPill: (() -> Void)? = nil
  var pillHint = ""
  @ViewBuilder var trailing: Trailing
  @Environment(\.pad) private var pad
  @Environment(\.isPresented) private var pushed

  var body: some View {
    if pad { bar } else {
      ZStack(alignment: .top) {
        HStack {
          BackButton()
          Spacer(minLength: 0)
          trailing
        }
        .padding(.horizontal, T.pad)
        VStack(spacing: avatarRound ? -T.s2 : -T.s1) {
          if let avatar {
            if avatarRound {
              avatar.frame(width: T.headerAvatar, height: T.headerAvatar).clipShape(Circle())
                .overlay(Circle().stroke(T.ground, lineWidth: 2))
                .accessibilityHidden(true)
            } else {
              avatar.frame(width: T.headerAvatar, height: T.headerAvatar).accessibilityHidden(true)
            }
          }
          if let onPill { Button(action: onPill) { pill }.buttonStyle(.plain).accessibilityHint(pillHint) } else { pill }
          if let session, !session.servers.isEmpty || !session.waiters.isEmpty { ServerBadges(session: session).padding(.top, T.s3) }
        }
        // Under an avatar the pill sits below the round buttons, so it may take the width (a long title is cut much
        // later); without one it shares their line and keeps clear of them.
        .padding(.horizontal, avatar == nil ? T.headRoom : T.pad)
      }
      .padding(.top, T.s05).padding(.bottom, T.s2)
      // As in Buzz (Alex, 22 Dec): what scrolls under the head stays there, blurred and veiled, instead of being cut off
      // by a solid ground; the blur thins out a little below the head. At rest the first message stands fully below it
      // (ChatHeadFrame's inset is the head plus this fade).
      // Under the round buttons and the pill (down to `stop`, where the head ends) the blur and the veil are thick
      // enough that nothing beside or under the pill stays readable; they thin out only in the fade below the head.
      .background {
        GeometryReader { g in
          let stop = max(0.5, 1 - ChatHeadFrame<EmptyView>.fade / max(1, g.size.height))
          // The fade still covers and blurs (a line cut by the pill is never half-readable under it); only its last
          // points run out into the transcript.
          let at = { (f: CGFloat) in stop + (1 - stop) * f }
          ZStack {
            Rectangle().fill(.regularMaterial)
              .mask(LinearGradient(stops: [.init(color: .black, location: 0), .init(color: .black, location: at(0.9)), .init(color: .clear, location: 1)], startPoint: .top, endPoint: .bottom))
            Rectangle().fill(T.ground)
              .mask(LinearGradient(stops: [.init(color: .black.opacity(0.94), location: 0), .init(color: .black.opacity(0.94), location: stop), .init(color: .black.opacity(0.92), location: at(0.6)), .init(color: .black.opacity(0.6), location: at(0.85)), .init(color: .clear, location: 1)], startPoint: .top, endPoint: .bottom))
          }
        }
        .padding(.bottom, -ChatHeadFrame<EmptyView>.fade)
        .ignoresSafeArea(edges: .top)
        .allowsHitTesting(false)
      }
    }
  }

  /// iPad: the title over the messages, the actions on the right, the way back only on a page opened from another.
  private var bar: some View {
    PadHeadRow(column: true) {
      if pushed { BackButton() }
    } title: {
      let words = VStack(alignment: .leading, spacing: T.s05) {
        HStack(alignment: .firstTextBaseline, spacing: T.gapIcon) {
          if session?.call == true { CallMark() }
          Text(title).font(PadHead.font).foregroundStyle(T.ink).lineLimit(1).padProbe("page.name")
        }
        if (subtitle ?? "").isEmpty == false || status != nil {
          HStack(spacing: T.gapIcon) {
            if let subtitle, !subtitle.isEmpty { Text(subtitle).font(T.meta).foregroundStyle(T.ink2).lineLimit(1) }
            if let status { status }
          }
        }
      }
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isHeader)
      if let onPill { Button(action: onPill) { words.contentShape(Rectangle()) }.buttonStyle(.plain).accessibilityHint(pillHint) } else { words }
    } trail: {
      if let session, !session.servers.isEmpty || !session.waiters.isEmpty { ServerBadges(session: session).fixedSize() }
      trailing
    }
    .background { HeadGround() }
  }

  private var pill: some View {
    VStack(spacing: 0) {
      HStack(alignment: .firstTextBaseline, spacing: T.gapIcon) {
        if session?.call == true { CallMark() }
        Text(title).font(.headline).foregroundStyle(T.ink).lineLimit(1)
      }
      if (subtitle ?? "").isEmpty == false || status != nil {
        HStack(spacing: T.gapIcon) {
          if let subtitle, !subtitle.isEmpty { Text(subtitle).font(T.ui).foregroundStyle(T.ink2).lineLimit(1) }
          if let status { status }
        }
      }
    }
    .padding(.horizontal, T.pad).padding(.vertical, subtitle == nil && status == nil ? T.s2 : T.s15)
    .frame(minHeight: T.round)
    .glassEffect(.regular, in: Capsule())
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
  }
}

extension ChatHeader where Trailing == EmptyView {
  init(title: String, subtitle: String? = nil, avatar: AnyView? = nil) {
    self.title = title; self.subtitle = subtitle; self.avatar = avatar; self.trailing = EmptyView()
  }
}

/// A round face with a symbol or Jeff's mark, for chat heads and message avatars.
struct GlyphAvatar: View {
  var symbol: String? = nil
  var jeff = false
  /// An image asset drawn whole (T3's logo) or as a template (Buzz's bee).
  var image: String? = nil
  var letter: String? = nil
  var color: Color? = nil
  var body: some View {
    ZStack {
      // Jeff stands free (no plate); everything else on its surface or colour.
      Rectangle().fill(jeff ? Color.clear : (color ?? T.surface))
      if jeff { JeffFace(size: 62) }
      else if image == "Logo-t3" { Image("Logo-t3").resizable().scaledToFill() }
      else if let image { Image(image).resizable().scaledToFit().padding(T.padCardC) }
      else if let symbol { Image(systemName: symbol).font(.system(size: 20, weight: .semibold)).foregroundStyle(color == nil ? T.ink : .white) }
      else if let letter { Text(letter).font(.system(size: 22, weight: .semibold)).foregroundStyle(color == nil ? T.ink : .white) }
    }
  }
}

/// A chat's head floats over the transcript as an overlay (drawn above the text, so its fade really covers what
/// scrolls under it; a top safe-area inset is drawn below scroll content on iOS 26), and the transcript starts
/// under it by the head's measured height.
/// Every chat (SessionView, JeffChatView, T3, Buzz threads): the content's top inset is the floating head's height
/// plus its fade, so a transcript starts fully below the head and only scrolls under it.
struct ChatHeadFrame<H: View>: ViewModifier {
  /// The fade under the head (ChatHeader's background).
  static var fade: CGFloat { 24 }
  let head: H
  @State private var height: CGFloat = 120
  func body(content: Content) -> some View {
    content
      .safeAreaPadding(.top, height + ChatHeadFrame<EmptyView>.fade)
      .overlay(alignment: .top) {
        head.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
      }
  }
}

extension View {
  func chatHead<H: View>(@ViewBuilder _ head: () -> H) -> some View { modifier(ChatHeadFrame(head: head())) }
}

// MARK: - Faces

/// Jeff as a still: a picture of the real 3D figure with the white chef's hat in its resting pose (asset JeffStill,
/// light and dark, rendered from web/src/ui/jeffAvatar.ts by scripts/jeff-still.ts), never a drawing of its own
/// (DESIGN.md "Jeff avatar"). For the tab, the pill, lists, chips and message avatars, and as the live JeffAvatar's
/// stand-in until it has drawn.
struct JeffFace: View {
  var size: CGFloat = 24
  var body: some View {
    Image("JeffStill").resizable().interpolation(.high).antialiased(true)
      .frame(width: size, height: size)
      .accessibilityHidden(true)
  }
}

/// T3 Code's real logo.
struct T3Logo: View {
  var size: CGFloat = 24
  var body: some View {
    Image("Logo-t3").resizable().scaledToFit().frame(width: size, height: size)
      .clipShape(RoundedRectangle(cornerRadius: size * 0.24, style: .continuous))
      .accessibilityHidden(true)
  }
}

/// Buzz's bee, in the ink colour.
struct BuzzBee: View {
  var size: CGFloat = 22
  var body: some View {
    // The bee in its own colours (a dark variant for dark mode keeps its eyes and stripes).
    Image("Logo-buzz").resizable().scaledToFit().frame(width: size, height: size).accessibilityHidden(true)
  }
}

// MARK: - Messages

/// The 36pt squircle beside someone else's message (radius 10).
struct MessageAvatar<Content: View>: View {
  @ViewBuilder var content: Content
  var body: some View {
    content.frame(width: T.chatAvatar, height: T.chatAvatar)
      .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
      .accessibilityHidden(true)
  }
}

/// Jeff's or T3's face in a transcript.
struct AgentFace: View {
  let who: String
  var body: some View {
    // Jeff: his face alone, round, no grey plate behind it; T3: its logo in the squircle.
    if who == "T3" { MessageAvatar { Image("Logo-t3").resizable().scaledToFill() } }
    else { JeffFace(size: T.chatAvatar + 4).frame(width: T.chatAvatar, height: T.chatAvatar) }
  }
}

/// Someone else's bubble: #262628, radius 20, padding 14/12, no tail.
struct OtherBubble<Content: View>: View {
  @ViewBuilder var content: Content
  var body: some View {
    VStack(alignment: .leading, spacing: T.gap) { content }
      .padding(.horizontal, T.pad).padding(.vertical, T.s3)
      .background(T.bubble, in: RoundedRectangle(cornerRadius: T.bubbleRadius, style: .continuous))
      .environment(\.markdownHug, true)
  }
}

/// Alex's bubble: Buzz blue, white text and white underlined links.
struct MineBubble<Content: View>: View {
  @ViewBuilder var content: Content
  var body: some View {
    VStack(alignment: .leading, spacing: T.gap) { content }
      .padding(.horizontal, T.pad).padding(.vertical, T.s3)
      .background(T.mine, in: RoundedRectangle(cornerRadius: T.bubbleRadius, style: .continuous))
      .environment(\.markdownHug, true)
      // Ink resolves to white on the blue in both modes.
      .environment(\.colorScheme, .dark)
  }
}

/// Plain text with tappable, underlined links.
@MainActor func linkified(_ s: String) -> AttributedString {
  var a = AttributedString(s)
  guard let det = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return a }
  for m in det.matches(in: s, range: NSRange(s.startIndex..., in: s)) {
    guard let r = Range(m.range, in: s), let url = m.url,
      let lo = AttributedString.Index(r.lowerBound, within: a), let hi = AttributedString.Index(r.upperBound, within: a) else { continue }
    a[lo..<hi].link = url
    a[lo..<hi].underlineStyle = .single
  }
  return ChatKeep.on ? Links.hideTokens(a) : a
}

/// Hairline – calendar glyph with the day – "Heute" / "Gestern" / the date – hairline.
struct DayLine: View {
  let date: Date
  var body: some View {
    let cal = Calendar.current
    let word = cal.isDateInToday(date) ? "Heute" : cal.isDateInYesterday(date) ? "Gestern"
      : date.formatted(Date.FormatStyle(locale: Locale(identifier: "de_DE")).weekday(.wide).day().month(.wide))
    HStack(spacing: T.gap) {
      Rectangle().fill(T.hair).frame(height: 1)
      HStack(spacing: T.gap) {
        CalendarGlyph(day: cal.component(.day, from: date))
        Text(word).font(T.meta).foregroundStyle(T.ink2)
      }
      .fixedSize()
      Rectangle().fill(T.hair).frame(height: 1)
    }
    .padding(.top, T.gapSec).padding(.bottom, T.s2)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(word)
  }
}

struct CalendarGlyph: View {
  let day: Int
  var body: some View {
    VStack(spacing: 0) {
      Rectangle().fill(Color(hex: "#e5484d")).frame(height: 5)
      Text("\(day)").font(.system(size: 11, weight: .medium)).monospacedDigit().foregroundStyle(.black)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
    .frame(width: 20, height: 20)
    .background(Color.white)
    .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
  }
}

/// Under a message with replies: a bent line from the bubble, then "N Antworten".
struct ThreadHint: View {
  let count: Int
  let open: () -> Void
  var body: some View {
    Button(action: open) {
      HStack(alignment: .center, spacing: T.gap) {
        ThreadCurve().stroke(T.hair, style: StrokeStyle(lineWidth: 2, lineCap: .round))
          .frame(width: 14, height: 16).offset(y: -6)
        Text(count == 1 ? "1 Antwort" : "\(count) Antworten").font(T.ui).foregroundStyle(T.ink2)
      }
      .padding(.leading, T.s4)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }
}

struct ThreadCurve: Shape {
  func path(in r: CGRect) -> Path {
    var p = Path()
    p.move(to: CGPoint(x: r.minX, y: r.minY))
    p.addLine(to: CGPoint(x: r.minX, y: r.maxY - 8))
    p.addQuadCurve(to: CGPoint(x: r.minX + 8, y: r.maxY), control: CGPoint(x: r.minX, y: r.maxY))
    p.addLine(to: CGPoint(x: r.maxX, y: r.maxY))
    return p
  }
}

/// "0 Antworten" and a hairline under the root of a thread.
struct RepliesLine: View {
  let count: Int
  var body: some View {
    HStack(spacing: T.gapBar) {
      Text(count == 1 ? "1 Antwort" : "\(count) Antworten").font(T.ui.weight(.semibold)).foregroundStyle(T.ink).fixedSize()
      Rectangle().fill(T.hair).frame(height: 1)
    }
    .padding(.top, T.s4).padding(.bottom, T.s1)
  }
}

// MARK: - Buttons

/// Primary action: ink capsule (never blue). Secondary: chip capsule.
struct PillButtonStyle: ButtonStyle {
  var primary = true
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.subheadline.weight(.semibold))
      .foregroundStyle(primary ? T.onInk : T.ink)
      .padding(.horizontal, T.pad).frame(minHeight: 36)
      .background(primary ? T.ink : T.chip, in: Capsule())
      .opacity(configuration.isPressed ? 0.7 : 1)
      .scaleEffect(configuration.isPressed ? 0.96 : 1)
      .animation(.snappy(duration: 0.15), value: configuration.isPressed)
      // 44pt to tap, 36pt to see: the extra height is hit area only and takes no room in the layout
      .padding(.vertical, T.s1).contentShape(Rectangle()).padding(.vertical, -T.s1)
  }
}

// MARK: - Action sheet

struct SheetAction: Identifiable {
  let id = UUID()
  let icon: String
  let label: String
  var destructive = false
  let run: () -> Void
}

/// The long-press sheet (Buzz): an optional row of quick reactions with a plus, a row of equal tiles, inset
/// groups below (separators only inside a group, flush with the label), destructive in red. Its height is
/// the height of what it holds.
struct ActionSheet: View {
  var title: String? = nil
  var reactions: [String] = []
  /// Emojis this person already reacted with (drawn as chosen).
  var reacted: Set<String> = []
  var react: ((String) -> Void)? = nil
  var moreReactions: (() -> Void)? = nil
  var tiles: [SheetAction] = []
  var groups: [[SheetAction]] = []
  /// A quiet heading over a group (same index as `groups`; nil = none).
  var groupTitles: [String?] = []
  @Environment(\.dismiss) private var dismiss
  @State private var height: CGFloat = 300

  var body: some View {
    let content = VStack(spacing: T.gapCard) {
      if let title {
        Text(title).font(T.meta).foregroundStyle(T.ink2).lineLimit(2).multilineTextAlignment(.center)
          .frame(maxWidth: .infinity)
      }
      if !reactions.isEmpty, let react {
        HStack(spacing: 0) {
          ForEach(reactions, id: \.self) { e in
            Button { dismiss(); react(e) } label: {
              Text(e).font(.system(size: 28))
                .frame(width: 50, height: 50)
                .background(reacted.contains(e) ? T.ink.opacity(0.25) : T.chip, in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Mit \(e) reagieren")
            .frame(maxWidth: .infinity)
          }
          if let moreReactions {
            Button { dismiss(); moreReactions() } label: {
              Image(systemName: "plus").font(.system(size: 22)).foregroundStyle(T.ink)
                .frame(width: 50, height: 50).background(T.chip, in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Andere Reaktion")
            .frame(maxWidth: .infinity)
          }
        }
      }
      if !tiles.isEmpty {
        HStack(spacing: T.gapBar) {
          ForEach(tiles) { a in
            Button { dismiss(); a.run() } label: {
              VStack(spacing: T.gap) {
                Image(systemName: a.icon).font(.system(size: 22, weight: .regular)).frame(height: 26)
                Text(a.label).font(.system(size: 16, weight: .medium)).lineLimit(1).minimumScaleFactor(0.75)
              }
              .foregroundStyle(a.destructive ? T.red : T.ink)
              .frame(maxWidth: .infinity).frame(height: 88)
              .background(T.chip, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
              .contentShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
            }
            .buttonStyle(.plain)
          }
        }
      }
      ForEach(Array(groups.enumerated()).filter { !$0.element.isEmpty }, id: \.offset) { gi, g in
        if gi < groupTitles.count, let t = groupTitles[gi] {
          Text(t).font(T.meta).foregroundStyle(T.ink2).frame(maxWidth: .infinity, alignment: .leading).padding(.leading, T.pad + T.inset).padding(.bottom, -T.s2)
        }
        VStack(spacing: 0) {
          ForEach(Array(g.enumerated()), id: \.element.id) { i, a in
            Button { dismiss(); a.run() } label: {
              HStack(spacing: T.s4) {
                Image(systemName: a.icon).font(.system(size: 20, weight: .regular)).frame(width: 28)
                Text(a.label).font(.body).lineLimit(1)
                Spacer(minLength: 0)
              }
              .foregroundStyle(a.destructive ? T.red : T.ink)
              .padding(.horizontal, T.pad + T.inset).frame(height: 56)
              .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if i < g.count - 1 {
              // the hairline starts under the words: past the icon's column
              HStack(spacing: T.s4) { Color.clear.frame(width: 28, height: 1); Rectangle().fill(T.hair).frame(height: 1) }
                .padding(.horizontal, T.pad + T.inset)
            }
          }
        }
        .background(T.chip, in: RoundedRectangle(cornerRadius: 28, style: .continuous))
      }
    }
    .padding(.horizontal, T.pad + T.inset).padding(.top, T.gapSec).padding(.bottom, T.s3)

    ScrollView { content.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 } }
      .scrollBounceBehavior(.basedOnSize)
      .presentationDetents([.height(min(height, 680))])
      .presentationDragIndicator(.visible)
      .presentationCornerRadius(42)
      .presentationBackground(T.surface)
  }
}

/// "+": every other reaction, as a grid of emoji.
struct EmojiPicker: View {
  let pick: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  static let all = "😀 😂 🥲 😊 😍 🤔 😮 😅 😬 😢 😡 🥳 😎 🤯 🙄 😴 👍 👎 👏 🙌 🙏 💪 🤝 👀 👋 🫡 ✌️ 👌 ❤️ 🔥 ✨ 🎉 💯 ✅ ❌ ⚠️ ❓ 💡 🚀 🐛 📌 📎 ⏰ 💬 🤖 🧠 💻 🏠"
    .split(separator: " ").map(String.init)
  var body: some View {
    ScrollView {
      LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 6), spacing: T.s3) {
        ForEach(Self.all, id: \.self) { e in
          Button { dismiss(); pick(e) } label: { Text(e).font(.system(size: 32)).frame(width: 48, height: 48) }
            .buttonStyle(.plain)
            .accessibilityLabel("Mit \(e) reagieren")
        }
      }
      .padding(T.pad + T.inset).padding(.top, T.s3)
    }
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
    .presentationCornerRadius(42)
    .presentationBackground(T.surface)
  }
}

// MARK: - Navigation

/// With the navigation bar hidden, the edge swipe back still works.
extension UINavigationController: @retroactive UIGestureRecognizerDelegate {
  override open func viewDidLoad() {
    super.viewDidLoad()
    interactivePopGestureRecognizer?.delegate = self
  }
  public func gestureRecognizerShouldBegin(_ g: UIGestureRecognizer) -> Bool {
    g == interactivePopGestureRecognizer ? viewControllers.count > 1 : true
  }
}

extension View {
  /// The Buzz page: no navigation bar, the ground edge to edge.
  func buzzPage() -> some View { modifier(BuzzPage()) }
  /// A chat: like a page, and the tab bar goes away while it is open.
  func buzzChat() -> some View { modifier(BuzzChat()) }
}

private struct BuzzPage: ViewModifier {
  @Environment(\.pad) private var pad
  @Environment(\.padSide) private var side
  func body(content: Content) -> some View {
    // iPad: a list stands on its column, a page beside it brings the document pane.
    if pad { if side != nil { content } else { content.padPage() } }
    else { content.toolbar(.hidden, for: .navigationBar).background(T.ground.ignoresSafeArea()) }
  }
}
private struct BuzzChat: ViewModifier {
  @Environment(\.pad) private var pad
  func body(content: Content) -> some View {
    if pad { content.buzzPage() } else { content.buzzPage().toolbar(.hidden, for: .tabBar) }
  }
}
