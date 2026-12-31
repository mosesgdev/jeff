# Design — Jeff

The visual language of the Jeff app. Every new screen, card and control follows this file; nothing
new is styled on its own. `PRODUCT.md` says what the app is and how it talks; this file says how it
looks and moves.

**Sources of truth, in order:**
1. This file (intent and rules).
2. `web/src/redesign/tokens.css` (every value), `components.css` + `ui.tsx` (every component).
3. The in-app **Bauteile** page (user menu): every component in every state, light and dark.
4. The approved mockup `design/redesign/jeff-app-mockup.html` v16 (layout and behaviour reference).

**Elyx (design files):** the repo root is an Elyx project (`elyx.json`, `design/`, see `design/README.md`). Its tokens
in `design/tokens/` are generated from `web/src/ui/tokens.css` by `node scripts/elyx-tokens.ts`; `tokens.css` stays the
one source, so run the script after changing it. Elyx screens place the real components from `web/src/ui/`.

If you need a value that is not a token, or a component that is not in `ui.tsx`, add it there and to
Bauteile first, then use it. Never inline a colour, radius, size or shadow in a feature.

---

## 1. Character

*Calm, precise, attentive.* A quiet desk with the right sheet on top, not a control room.

Built for someone with ADHD who abandons busy tools. The test for every screen: **can Alex see in one
second what the one thing is?** If not, take something away.

References: T3 Code (one thing, nothing else), the clonk-like spaciousness of the approved mockup,
Linear's restraint. Anti-references: dashboards, widget grids, neon or purple AI gradients,
glassmorphism soup, coloured calendar blocks, chat apps with five toolbars.

## 2. Principles

1. **One main thing per screen.** The stage holds one view. Navigation is the navbar on top (or, per device, the collapsed rail); work on one item
   is Fokus; everything else is a menu, sheet or toast that goes away again.
2. **Farbe nur für Status und Bereichspunkt (Alex, 21 Dec).** The interface is neutral ink on neutral surfaces.
   Colour carries meaning only: a session's status mark (läuft blue, fertig green, braucht dich amber,
   fehlgeschlagen muted red, section 4 "Status") and the Bereich dot before a Bereich heading. Unread marks
   in the navigation (bell, tab bar, rail, Eingang) stay blue, and so do the question and approval cards.
   Cards, rows, titles, pills and the tab bar are never tinted. Primary actions are ink, never blue.
3. **Hierarchy by size, weight and space, not by boxes.** One large thing (hero 30 or title 20), then
   13/12 text. Group with space before you reach for a border. Hairlines are 8–9% and rare.
4. **Prepared and quiet until approved.** Drafts and Jeff's proposals sit in the warm tint. A changed
   value is tinted until Alex accepts it. Nothing that leaves the app looks finished before he acts.
5. **Show the source.** Every row and card carries its Bereich (swatch + name) and the real logo of
   the layer underneath. Logos are grey at rest and take colour on hover or when active.
6. **Keyboard first, neutral focus.** Every interactive element has a visible `:focus-visible` ring:
   2px in the ink colour, 2px offset. Never blue, because blue means "needs you" (decided 03.12.2026).
   Exception: inside the question cards (Jeff's Frage-Karte `.rd-ask`, T3's `.rd-t3ask`), which are blue
   "needs you" surfaces already, options and the answer field show focus as a blue box-shadow ring
   (1.5px inset + 3px soft halo) without layout shift (Alex, 9 Dec).
   The composer's round controls (`+`, mic, send/stop) draw the same ink ring as box-shadow (1.5px field gap + 1.5px
   ink, 36px across), so it stays concentric with the pill's corner and never touches its edge (Alex, 20 Dec).
7. **Jeff is present, not loud.** One animated Jeff per context: the rail, the greeting, the newest
   Jeff message. Older ones are still.

## 3. Space and planes

Three planes, always in this order of attention:

| Plane | Token | What it holds |
| :--- | :--- | :--- |
| **Ground** | `--ground` (tinted per Bereich) | The whole window, edge to edge. Wallpaper lives here and is never boxed in. |
| **Navigation** | `--float` islands and pills, `--railink` | The navbar on top (main view, Alex 22 Dec): three floating islands, see "Zwei Navigationsformen". Or, per device, the collapsed rail floating on the ground in two pills: toggle, Jeff, Eingang and Bereiche in the top one; modules and the user menu in the bottom one. Nothing in the rail floats without a surface. No rail panel. |
| **Stage** | `--sheet` | ONE lifted sheet per view (radius 20, `--float-shadow`): `--float` on a plain ground, frosted `--frost` (`--gop`, `--fblur`) over a background, whose wallpaper stays sharp around it. The Eingang has no sheet: its cards are the surfaces, its heading sits on the ground (with a soft halo of the stage colour over a wallpaper). The Kalender (and Planen) is one panel with its head inside, like Life OS (Alex, 21 Dec). |

Floating surfaces on the ground (rail pills, a side card beside a sheet, Eingang cards, the Kalender panel) use
`--float` (the raised colour at ~85%, see-through) with `--float-shadow`, and blur what is behind them when a
background is set. The geometry is the same with and without a background; Aussehen only changes colours.

**No container inside a container; columns are areas of the one stage (rule; Alex, 6 and 8 Dec).** Every
view, with or without a background, light or dark, has exactly one sheet. A browser or terminal beside a session,
a Buzz channel list, the open channel and its thread are areas of that sheet, split by the dividers (which also
drag), never panels with their own background or radius. Exception: a Bereich with an open session, see "Spalten
trennt Fläche, keine Linie" below.
Inside the sheet nothing floats: a composer is a filled field (`--field`) flush at the bottom of its area, with the
same inset as the content and 12px above the sheet's bottom edge (the rail's bottom line); the side column and
the pane are plain areas, the terminal's text area the colour of its area; an open side section has no fill.
A card that sits beside the sheet (the side column next to a Bereich list) floats directly on the ground, never
inside another surface.

**Spalten trennt Fläche, keine Linie (rule; Alex, 21 Dec, from the mockup).** A Bereich with an open session
(`.rd-split.open.with-tree`) has no vertical line anywhere. The list lies straight on the ground (the Bereich's tint)
and its composer gets a surface of its own (`--raise` + `--ground-field-ring`); the session is a card of its own
(radius 20 like the rail pills, `--sheet`, `--sheet-shadow`: in dark a visible 11% edge, else the card dissolves),
12px beside the list, its top on the rail's first pill (`--card-top`: 4px, 0 in the Mac shell, where the sheets keep
the window's top line). The divider is that 12px gap: it still drags (double click resets) and shows its line only
under the pointer or while dragging. The session's side column is a tinted inset surface (`--soft`, radius 12, 8px
from the card's edges: 20 = 12 + 8), no line. List head, session head and the side column's first head row share one
centre line (card top + 26px); both composers end on one bottom line. No hairline under the session head (it spans
only the chat column and would stop before the side column): a scrolled chat fades out under it instead. Over a
background or video the list never lies bare on the picture: it becomes the same frosted sheet (veil, blurred copy
under `data-bgb`), so two cards with the 12px gap, the same geometry as without. A browser or terminal beside the
session lives inside the card; its own divider stays (Alex, 20 Dec).
Eine Seitenkarte neben dem Sheet teilt Ober- und Unterkante mit dem Sheet (Alex, 15 Dec): full height, same radius,
12px from the sheet and from the window's edge, longer content scrolls inside; its first row sits on the sheet
title's centre line. It never starts on the rail's top line and never ends where its content ends.
Floating layers (Fokus, Jeff panel, menus, Aussehen) sit above with `--pshadow` or `--lift-shadow`. Fokus dims what is behind it to 45%.

**Fixed measures** (change them in one place, never per screen):

| Element | Size |
| :--- | :--- |
| Navbar | The main view (Alex, 22 Dec): three islands on top, radius 14, icon buttons 36px (40px hit area). On the Mac the traffic lights sit in the left island. From 900 to 1100px (Alex, 23 Dec) it fits the window: the five modules fold into one button "Module" (grid icon, or the open module's) with a menu, the search keeps its whole placeholder down to 1100px (the middle island at least 300px; Alex, 23 Dec), below that ⌘J goes
first, then the placeholder ellipsizes; the Bereich's name gives way only after the search; Heute, Jeff, Eingang, the side column switch, focus and the avatar always stay. From 1101px unchanged. |
| Rail | Second form per device (⌘⇧S): 64px collapsed (pills 52px wide, radius 26); the open form (200px) exists but never appears in designs or screenshots. On the Mac the first pill starts below the traffic lights, which sit on the ground. |
| Jeff in the rail | 76px open, 44px collapsed (inside the top pill) |
| Window layout | 12px insets and gaps round rail, stage and aside. Composer pill radius 24, side cards radius 20. The same in every place, with or without a background. |
| Eingang | list column 300px, cards column 520–680px (grows with the window), 64px apart, 64px top air (space audit, 20 Dec) |
| Page head (`.rd-phead`: Jeff, Bereich, Projekt, Kalender) | one line, 36px, title `--t-title`, numbers beside it in `--ink3`, actions right; 24px below the sheet top. The Kalender's head is the first band of its panel (52px). Never a second line or an empty band (space audit, Alex 20 Dec) |
| Fokus card | 820px, radius 20 |
| Reading width (threads, sessions) | max 560px; bubbles max 78% |
| Floating side panel | 380px |
| Thread pane: list column beside an open thread | 340px |

**Bento rule for work views (Session, and anything like it):** by default only the transcript and
the composer.

**Nebenbereich (Alex, 21 Dec, "wie T3", Variante 1):** everything beside a session lives in one area to the right of
the chat, in the place of the side column: a switch on top, **Unter-Sessions · Browser · Terminal** (a document or a
side question join it while they exist), one section at a time. Rules:
- **Nothing opens by itself.** Not on entering a session, not on the next visit, not on a link click: a clicked link
  waits in the Browser section and a quiet chip in the header ("Link im Browser") shows it on a click. The area opens
  from the header button (dot while an Unter-Session runs or waits), the switch, the session's "···" menu, the Mac
  menu "Ansicht" and the hotkeys **⌥⌘U** Unter-Sessions, **⌥⌘B** Browser, **⌥⌘T** Terminal (the same key again
  closes; shown in the switch's tooltips and the menus).
- **Closing only hides** (×, Esc, the same hotkey, a click beside the sheet): the page keeps its tab and the
  terminal keeps running while the session is open. A reload brings the area back closed, without a terminal.
- **Beside a coordinator the same** (Alex, 27 Dec): the chip "Link im Browser" stands in the project's head too, left of
  "Sessions und Kontext"; narrow it is its icon, never gone. The column "Sessions und Kontext" stays beside the browser from
  1280px; narrower it folds away while the browser is in front (the head's button and the navbar's switch lay it over
  as a sheet) and comes back with its tab when the browser closes.
- **Artefakte, N** (Alex, 29 Dec): a tab of its own while this session has published any, newest first, only its own (not
  its Unter-Sessions'), also without a project or a Bereich. The row and the click are the coordinator's
  (`ArtifactRow`), without the session's name. No artifacts, no tab. Up to 640px only the chosen tab keeps its word, the others their icon.
- **The chat stands centred beside the area** (Alex, 28 Dec; replaces "the chat keeps its left edge" of 21 Dec). Beside
  every section (Unter-Sessions, Browser, Terminal, document, side question) messages, status row and composer stand centred
  in their column, all three on the same edges, up to 560px wide; a narrower column they fill with the normal side padding.
  Why: in a wide window the kept edge lay so far right that the chat was always squeezed to 320px at the right end of its
  column, with ~450px of nothing on its left. Never hold an old edge again. So that nothing jumps, the column glides from
  its old width to the new one while the area comes in from the right, and back when it closes (220ms); with
  prefers-reduced-motion at once. `web/test/kopf.browser.test.ts` (before every deploy) and the UX-Rundgang measure it.
- **The browser takes all the room** (Alex, 21 Dec): while it is in front (only when Alex brings it forward) the
  Bereich list folds away (rail: only the rail stays; navbar: the list goes), the chat keeps its 360px and the page
  gets the rest, so Desktop shows unscaled or as large as it gets. Closing it or switching to Unter-Sessions or the
  terminal brings the list back; the dragged width counts again. The list and its divider glide (220ms), nothing jumps;
  with prefers-reduced-motion it switches at once.
- **The chat never gives way to the list** (Alex, 23 Dec). Beside a browser, terminal or Unter-Sessions the chat gets
  its 560px first, then the list its width, the pane the rest while it keeps 640px (views.css --chat-min, Split.tsx
  ROW_WANT). Not enough: the list folds away first, only then the chat shrinks, down to 360px; under 732px of row the
  pane lies over the chat as a sheet. Folded for room, "Liste zeigen" (the one sidebar button) lays the list over the
  chat: card with a line of its own and --pshadow, the rest of the session (chat and pane) clearly dimmed (--scrim, 28% light / 50% dark) and out of reach (inert); where only a strip
  under 200px of chat would show, the list reaches to the pane's divider. A pick, a click on the scrim or Esc lays it
  back; in and out 200ms (fade + 8px), none with reduced motion. Wider again, or the pane closed, the list comes back by
  itself, if it was folded only for room.
- **Width**: the chat|pane line is always dragged (Alex, 23 Dec), beside the browser, the terminal and Unter-Sessions
  alike; the grip reaches both sides of the line, its line grows on hover. 560px of chat is only the start until Alex
  drags; dragged, the chat stays between 360px and the row less 360px of pane, its width is kept on this device and
  holds at the next opening; the grip lies over the area's own rows, so all of it drags; a double click on the line goes back to the start. Where that does not fit (even with
  the list folded), the area lies over the chat as a sheet (radius 18, 8px in, shadow).
- **Unter-Sessions show only there** on the session page (no cards in the chat, no rows in the side column); the
  Bereich list keeps them as navigation under their parent. A quiet list (status glyph, runner badge, title, time);
  the chosen one shows its status word, its last answer, "Ganz öffnen" and a field to write to it. iPhone: the same
  as a sheet from the session's head (branch button).
- The terminal names the machine it runs on and sits as a dark inset (radius 10, 8px in) like the browser's page.
  Esc closes the area (in the terminal Esc stays the shell's).
1Password is one button with 1Password's own logo (`OnePasswordLogo`, 16px, in its blue: the one coloured mark in
the otherwise monochrome toolbar, as "Icons" keeps real products' logos; Alex, 22 Dec) in both browser toolbars
(Browser page and pane), only while its extension runs; it opens 1Password's own popup as a small native window under
the logo (ARCHITECTURE.md "Browser"), nothing of it is
drawn in the page.
The browser pane's device sizes (Desktop, Laptop, Tablet, Mobil) sit behind one icon in its toolbar with a native
menu (a page menu would lie under the native view), ⌃1–⌃4; a device shows centred in a plain 1px frame
(`--imgo`, square corners like the native page in it) under a one-line label ("Mobil 390×844 · 62 %", `--ink2`), scaled
down but never up. The browser page itself is a native Chromium view laid over the app, not DOM: it is visible only while a
BrowserPane (or the Browser page) is mounted and reports its box. Every load of the app page (reload, deploy,
⌘R, crash) hides it in the shell; the tabs stay open (Alex, 15 Dec: a leftover view sat over the Eingang and
could not be closed).
The terminal opens on the machine the session runs on (T3 → MacBook, Hermes → Mini 1) in the folder it
works in (`views/SessionPane.tsx`, `server/term`).

**Nebenfrage (/btw) und Abzweigen (/branch) (Alex, 15 Dec).** Typing `/` (or `/b`) at the start of a session's
composer opens the slash menu above the field (`Composer` `commands`, `ui.tsx`; Bauteile "Slash-Menü"): `/btw` "Nebenfrage:
eigene Session daneben, kennt diesen Verlauf, schreibt nicht hinein" and `/branch` "Abzweigen: ganze Session kopieren und
dort dauerhaft weiterarbeiten". A card on `--raise`, 1px `--line`, radius 12, `--card-shadow`; the command in
`var(--f-mono)` `--ink`, the hint in `--ink2`; rows 36px, radius 8, 4px inside the card (8 = 12 − 4); the active row on `--sel`. Arrows choose, Enter or Tab takes one, Esc
closes; it filters while typing and closes once a space follows the command. `/btw <Frage>` + Enter opens the side
question **to the right of the session** as the pane kind `"session"` (`views/SessionPane.tsx`), like the browser: the
chat slims to its column, the side column gives way, the grip drags. Its head: a small grey `btw` (mono, `--soft`), the
title (the question, cut at a word, then a model title), "Beenden" as a quiet word (Alex, 28 Dec: two ✕ right under each
other looked the same). The area's ✕ and Esc only hide, the side question keeps its tab; "Beenden" takes it out of the area, its row
under the session stays. Under it one grey line (`--soft`, `--ink2`), the chat's first line, which scrolls with it and fades
under the title like the main chat: "Kennt den Verlauf von „<Titel>“ bis hier. Schreibt nicht hinein." Then the normal chat, the same `SessionView` (never a
copy), from the side question's own first message on, with its own composer ("Nebenfrage weiterführen", no slash menu).
Under each finished answer: "In Hauptsession übernehmen" (primary, ink) and "Verwerfen" (outlined). Übernehmen puts the
answer as a quote into the session's composer (the quote cards of the "Zitieren" function, source "Aus Nebenfrage
„<Titel>“") and closes the pane; Alex adds words and sends himself, nothing goes out by itself. Verwerfen only closes the
pane. "Kopieren" stands under every answer in a row of its own, 8px above the two buttons, never under them. `/btw` without words opens the pane empty with the focus in its composer; a refusal (Hermes or T3 not reachable)
is said in the pane and the question stays in its field. The side question stays a child row under its session
(`rd-kid` with the `btw` mark, as T3's side chats), and a click opens it again in the pane. `/branch` makes a full copy
as a session of its own and opens it on the stage. **Hermes' own commands (Alex, 15 Dec)** follow in the same menu,
from the session profile's gateway (`commands.catalog` through `GET /api/hermes/commands`, filtered to what works in
Jeff: no terminal, messenger or Desktop-only commands), skills last with a quiet `Skill` mark; about eight rows show,
the rest scroll, a long description ends in an ellipsis. The Bereich's start composer offers them too (and Jeff's `/t3`
where a repo is set); T3 sessions get only `/btw` and `/branch`; Buzz, mail and WhatsApp have no menu. A sent command
runs like in Hermes Desktop (`lib/slash.ts`): a skill or `/goal` starts a normal turn (the transcript shows the typed
line), a pure command (`/usage`, `/compact`, `/model`) answers a calm block in the transcript (`.rd-cmdnote`: the
command in mono `--ink3`, the answer in `--ink2` on `--soft`, radius 12; red when refused), an unknown command says
so there and nothing goes to the model. **iPhone:** the same slash menu over the composer (a tap takes a
command); `/btw` opens the side question as a sheet (head `btw`, title, ✕; the grey line, which stays; the chat, fading out under
them over `T.headFade`; the same two buttons), Übernehmen puts "Aus Nebenfrage „<Titel>“:" and the answer as a `> ` quote into the session's composer; its
row in the lists carries `btw`, and opening that row shows its session with the sheet.

**Side column (`views/Side.tsx`):** a 264px column on the right holding quiet folding sections: an icon, a
label and a count; folded it shows the first entry, open the rest (no fill either way). Beside a Bereich list
it is a floating card on the ground (`--float`, radius 20, the glass rim); beside a session it is a tinted inset
surface of the session card (`--soft`, radius 12, 8px in), never behind a line. Beside Jeff and a Bereich (no session open) it holds the context Jeff works with:
Eingang, Termine, Meetings, Dokumente, and the Bereich's Notizen and Memory from the Obsidian vaults (/ops is the source of truth, no
Hermes profile per Bereich); the Jeff page shows Eingang, Termine and Crons, and folds "Offen in /ops", Notizen,
Jeff's own memory, "Zuletzt getan" and Skills into one "Mehr" line at the foot (open state kept per device). A note
opens read-only in place of the cards, the column widening to 400px; back or Esc returns. Beside a session it holds the team (Jeff and his subagents with a
status dot; a click shows a subagent's transcript read-only in place of the chat), the session's files and
the Bereich's earlier sessions; the header's side icon hides it, and it hides itself when the pane is under
700px. Only cards with a real source appear; a Bereich without a vault folder names where it would go in one line.
**Context column grid (aside.rd-side.ctx, one CSS place in views.css "The context column"; Alex, 15 Dec).** Every
head and every row of every section (Mehr and those under it too): [icon box 16px] [text from the label's edge]
[meta right-aligned on one right edge]. A head's icon sits in the box; a row's mark (Eingang logo, a cron's dot, a
document) hangs in the same box on the same centre line; a row without a mark starts its text on the label's edge
all the same. Links ("Alle im Eingang", "Kalender öffnen") and quiet lines ("und 3 weitere", "7 pausiert") are rows
too. One row height (30px; clamped notes excepted), 4px between sections, every head keeps its chevron slot so the
counts end on one edge. Termine and Meetings have a date column (mono, tabular: day | time, 6ch+5ch, Meetings
9ch+5ch) so their titles start on one edge; an all-day Termin leaves the time empty ("ganztägig" in the tooltip).

**Projektliste im Bereich = nur Sessions; Meetings leben in der rechten Spalte und in der Meeting-Ansicht.** The
Bereich's project groups hold session rows only (count, dot and order too); the "Meetings" card shows five rows, a
series as one row, then "Alle Meetings".

**Navbar oben ist die Hauptansicht (Alex, 22 Dec, gilt dauerhaft; ersetzt "Eingeklappte Leiste ist die Hauptansicht"
vom 19 Dec).** Alex uses only the navbar on top; it is the default (`jeff.nav` = `top`, also without a stored value)
and how Jeff looks. Every design, mockup, artifact and screenshot shows the navbar on top; the open rail (200px) never
appears in any of them. In that form hierarchy, Unter-Sessions, status and open decisions must read cleanly. The
UX-Rundgang runs every width and theme with the navbar and adds one run with the collapsed rail (64px), never one with
the open rail. The collapsed rail stays a valid second form per device (⌘⇧S); its dot follows the same rule as the
session tree: a blue dot for "braucht dich" (`ownKind` need; the rail is navigation, its marks stay blue), a ring for "Läuft".

**Bereich wählen: every click counts (Alex, 29 Dec).** The menu opens on press, from any point of the button, whatever
runs. A button that opens a menu never gets smaller under the pointer (at 0.96 the release landed beside it and the
click was lost) and its pressed hit area reaches 4–6px past it. While a menu is open over a head, that head is no window
drag region (it swallowed clicks on menu rows). The Mac window takes the first click also while another app is in front
(`acceptFirstMouse`). `web/test/wege.browser.test.ts` clicks a raster of points in every run state. Under each Bereich the
menu lists its coordinators (13px `--ink2`, one line, no counts): one click to any of them.

**Hierarchie (Alex, 19 Dec, after Monocode v2; replaces "Sessionliste schmal" of 15 Dec).** Bereich → Projekt →
Session → Unter-Session, the same on the web and the iPhone:

| Level | Mark | Behaviour |
| --- | --- | --- |
| Bereich | In a Bereich the list is that Bereich only (Alex, 19 Dec: in the immoautomation channel the other channels have no business there): its name heads the list, its projects are the lines; the rail switches Bereiche. On Jeff's own page (no Bereich) every Bereich is one line (logo as app icon, name 14px/500) in config order, and only the Bereich of the open session is open, as the card. | A folded line shows what waits inside: a blue count for "braucht dich", else a ring when something runs. |
| Projekt | One line, 32px: a coloured app icon (20px, radius 6) with the project's initial in white, colour from `lib/projectColor.ts` (FNV-1a of the id over 8 muted hues; iPhone `T.projectColor`), name 13.5px. The same colour on the wide Bereich page (folder and tree line). | Every project with open sessions is one line, in a fixed held order; only the project of the open session is open, as a quiet bordered group card (radius 12, 1px `--line`, a 2.5% ink tint) holding its sessions. "Ohne Projekt" has a neutral icon. A Bereich without projects shows its sessions right under its name. |
| Session | 30px, indented under its project, 13px `--ink2` (`--ink`/500 when open or waiting), a status glyph in front. | Opening changes the highlight (`--sel`) and, across Bereiche or projects, which card is open; nothing else moves. Erledigt takes the line away at once and "N erledigt" counts it, also for the open session (it stays open beside the list; Alex, 20 Dec); only a session opened while already erledigt (from "N erledigt") keeps its line, so Alex sees where he is. Wieder öffnen brings the line back at once. |
| Unter-Session | Further in: its glyph stands under the parent's title (tile 20 + gap 8), a tree line from its parent (1.5px `--ink4`, rounded elbow), runner badge `T3` / `Hermes` (mono 9.5px), 12.5px. | Waiting and running ones always show; finished ones fold into "+N" that only Alex unfolds; Erledigt on an open one folds it at once. The same on the wide Bereich page and Jeff's page. |
| Status | Glyph: amber dot = braucht dich, muted red = blockiert, blue ring = läuft, green dot = neu, an empty ring = quiet. An open decision also says its word at the end (Frage, Freigabe, Braucht dich, Blockiert). | Never colour alone: the words for decisions, an aria-label for every glyph. |

Chrome stays low: "+" (new session in that Bereich or project) and "⋯" (the session's menu) appear only on hover or
focus. **A project's name leads to its coordinator** (Alex, 29 Dec; replaces "a click opens it for a look"), without one
to its page, also while a session of another project is open; the list stays. Folding is the small arrow's job (28px,
40px to hit, before "+"). "Ohne Projekt" has nothing to open: its whole line folds. "+" always starts a new session,
with a coordinator too (`…/direkt`). "N erledigt" opens the finished sessions right there, newest first, ten and then
more on a click; the open session stays (Alex, 29 Dec). A coordinated project is always
listed; its conversation has no row, its status glyph stands on the project's line. The content
beside the tree sits in an inset, rounded panel (margin 8, radius 12 = the sheet's 20 minus the gap, `--stage`, 1px `--line`). Polish: rows inside the card are
radius 8 (12 − 4 padding); +, ⋯ and "+N" press to 0.96 and reach 40px wide; a status change cross-fades its glyph and a
project opening staggers its rows, both only after the first paint and never with reduced motion.

**Braucht dich (Alex, 26 Dec; `SessionTree.tsx` Need, `lib/homeStatus.ts` needRows).** Over the tree stands what waits, across
every project of the Bereich (on Jeff's own page across all Bereiche): one 30px line each with status glyph, title, status word
(Frage, Freigabe, Braucht dich, Blockiert) and, small in `--ink3`, the project (without one, on Jeff's page, the Bereich). A
waiting Unter-Session stands there itself, not also its Haupt-Session. It is a shortcut: the tree under it stays exactly as it
is and every session keeps its place there; the open session is marked only in the tree. Nothing waits: no section. There is no
section for "Läuft". Lines entering or leaving it are the only movement in the held order, and they never move the tree under
the pointer: the scroll position makes up for them (`lib/steady.ts`; where it cannot, room is held open until the pointer
leaves); a line that leaves fades first (150ms). Folded away, "Liste zeigen" carries the number of these lines (15px amber
badge on the button's corner, so the head keeps its widths; also in its label: "Liste zeigen, 2 brauchen dich"); 0 shows no
number, "Session einblenden" never has one. No counterpart on the iPhone (no side list; Home already lists what waits first).

**Anruf-Zeichen (Alex, 29 Dec; `CallMark` in `ui/ui.tsx`, `Design/Chrome.swift` and the Mac launcher).** A call has a small
outline phone right before its title, 8px from it, `--ink3`, in every list (Jeff's page, Bereich, project, tree, Braucht
dich, Nebenbereich, search) and in the session's head; label "Anruf". The status glyph stays in front and keeps the
colour: the phone never has one, no fill, no motion. No tab, group or text for calls. What came out of the call stands
indented under it like every Unter-Session, also from another project or Bereich; in its own project it is a line of its
own, and one list never shows it twice.

**iPhone:** the same marks on the Bereich page and on Home: project app icons in the project colour, Unter-Sessions
with the tree line, status as icon and word. The runner is the row's logo (T3's logo, Jeff's face), not the `T3` /
`Hermes` badge: an iPhone row already has that icon, and badge plus logo plus "T3" in the meta line said it three times
(Alex, 22 Dec; §12 "Zeilen"). The accordion has no counterpart there: the
iPhone has no list beside an open session (a session takes the whole screen; on the iPad there is one, §12 "iPad").

**Session tree (beside an open session, `.rd-split-l`, `views/SessionTree.tsx`).** One tree on every way in (a
Bereich, Jeff's page, the Eingang, a notice); it stays mounted across Bereiche, its order holds while the split view is
open (`lib/stableOrder.ts`), a new session comes in at the top of its group. A session opened from elsewhere whose row
is out of sight scrolls into view; a row in sight never moves the list. The UX-Rundgang (`pnpm ux-tour`, after every
deploy) checks it: the skeleton (the Bereich's projects, or every Bereich on Jeff's page) is the same after every switch; with the same Bereich and
project open everything is the same; the open session is visible and marked; no sideways scroll; every Unter-Session
under its parent.

**Zwei Navigationsformen (Alex, 19 Dec; default since 22 Dec the navbar).** The navbar on top (default) or the collapsed
rail on the left, switched with ⌘⇧S (Ansicht → "Navigation oben/links"), kept per device (`lib/navMode.ts`, localStorage `jeff.nav`; without a stored value `top`, a stored `left` stays). The navbar is three
floating islands (`TopBar.tsx`, after Elyx Desktop and topbar-v2): left the macOS traffic lights inside the island (the Mac
app moves the real ones there, `shell:nav`; room only in the Mac app, `body.shell-mac`, exactly 60px: three 14px buttons
9px apart, measured 23 Dec; a browser has no lights and no gap), Jeff, Eingang with a quiet count, the Bereich switch "Name ▾" whose dropdown
shows per Bereich the blue count or the ring (and the switch itself the count waiting elsewhere); middle back, forward
and "Suchen oder Jeff fragen" (opens the Mac launcher and shows its shortcut, ⌘Space; without a launcher ⌘J: Jeff's
page, the cursor in its text field; Alex, 23 Dec); right the modules as icons, the side column switch (per device) and the avatar.
Islands radius 14 around 9px buttons (5px padding), icon buttons 36px with a 40px hit area. Both forms do the same and
the session tree is identical in both. The change of form cross-fades the window (View Transitions, 220ms), nothing
jumps; with reduced motion it changes at once. The iPhone has neither (no hotkey, its own tab capsule).

**Fokusmodus (Alex, 20 Dec, after Dia).** ⌘⇧F (Ctrl⇧F; Ansicht → "Fokusmodus"; also in the user menu and as an icon in the
navbar) hides the navigation (rail or navbar), the side columns (Kontext beside a Bereich, the team beside a session) and,
with a session open, the session tree beside it. The content takes the whole window: the sheet runs edge to edge (no
inset, no radius, no shadow); what has a max-width today (the session's chat column, the composer) stays centred at that
width; pages without a sheet (Eingang) keep the 12px inset. Kept per device (`lib/focusMode.ts`, localStorage
`jeff.focus`). The way back stays in reach: the left window edge (8px) brings the rail (or the navbar, from the top) back
as an overlay over the content, never pushing it; it stays while the pointer, the keyboard focus or one of its menus is in
it and leaves 120ms after. During a call the bar keeps its place and the navbar comes in under it, never over it. ⌘⇧F again, or Esc when nothing else needs Esc (no menu, dialog, open pane or overlay), ends it.
The first switch-on on a device shows a small hint at the left edge for 5s, never again. The change cross-fades in 140ms
(View Transitions); reduced motion: at once, the overlay without slide. In the Mac app the traffic lights are hidden while
it is on (`shell:focus`, `setWindowButtonVisibility`), the window's top 10px stay a drag zone; macOS full screen (⌃⌘F) is
separate and unchanged. Not in the iOS app: on the iPhone the tab capsule already gives the content the
whole screen, on the iPad the list folds away with the system's own button (§12 "iPad").

**Browser-Vollbild (Alex, 21 Dec).** With a pane open beside a session (browser above all, also terminal and document),
⌘⇧↩ (Ctrl⇧↩; Ansicht → "Browser Vollbild"; the pane toolbar's switch "Vollbild" / "Session einblenden" beside its close)
gives the pane the whole content area: the chat column with its head and composer and the divider hide (hidden, not
unmounted: a half-written message stays), the page area loses its inset and corners, so the browser lies flush with the
content area's edges. The Bereich list stays folded as with any pane; the navigation stays. The way back without the
keyboard is a quiet icon at the pane toolbar's left edge ("Session einblenden"), no banner. Esc goes annotate mode →
Vollbild → pane, one step per press; in the terminal Esc stays the shell's. Kept per session with the pane
(`lib/paneState.ts`, `jeff-pane:<id>`), it survives a reload and ends when the pane closes. Independent of Fokusmodus:
both together leave only the browser in the window. In the Mac app the menu item also fires while a browser tab has the
focus. Not on the iPhone: it has no browser pane.

**Bereichsansicht (Alex, 22 Dec; replaces "Bereich-Dashboard" of 19 Dec).** The side list navigates; a Bereich's page
shows every session of the Bereich **exactly once** (`lib/bereichModel.ts`, tested). Head: logo and name, one line
"1 braucht dich · 3 laufen · 1 neu" that is the sum of the rows below it (else "Alles ruhig"). Then, each only when it has
something: **Braucht dich** (answerable cards: Freigeben, Antworten, choices), **Projekte** (a project with open work is one
row: its app icon 22px, name 14/600, one line of its Ziel from context.md in `--ink2`, its state on the right "1 wartet · 1
läuft · 1 neu" (the head's short words; never cut, the Ziel line gives way); under it, on the name's edge, its running and newly answered sessions with glyph, `T3` badge,
title, their last line quiet, time, running Unter-Sessions on the tree line, finished ones only as "+N"; a waiting session
stands only under Braucht dich and counts in its project as "1 wartet"; at most three session lines per project, running
first, their last line one line, then "+N weitere" (12.5 `--ink3`) that opens the project; the state line still counts
everything; projects divided by a 1px `--line`). Below them, in the same list and never folded (Alex, 23 Dec: "aus den
Augen aus dem Sinn"), every open project without open work as one compact line: tile 22px, name 13.5/500 `--ink2`, its
Ziel cut to one line in `--ink3`, "Koordinator" when on, its last activity on the right (newest session, else the
folder; the last active first), no line between them; a click opens it, right-click its menu. Then the folded
"Abgeschlossen (N)", "+" on hover (always visible while the Bereich has no
project, with "Projekt anlegen"), then **Ohne Projekt** (the same rows). Right-click on a project row is its menu. The
right column starts with **Zuletzt fertig** (five, then "Alle N fertigen") and **Gemerkt im Bereich** (facts without
`project:`, five, then "Alle N anzeigen"), then Eingang, Termine, Meetings, Dokumente and Notizen; an empty card is left
out, never "Noch keine …". The composer stays at the bottom. Same order on the iPhone's Bereich page.

**Projekt mit Koordinator (Alex, 22 Dec).** The middle is the coordinator's conversation in the session's chat view; its
title row is the project's head ("← Bereich · Projekt ⋯ Koordinator an"; opened from a session, the arrow carries that
session's title and leads back to it, as do Esc and Zurück, also after a reload; "Alle Projekte in …" is then in "⋯"), the composer says "Aufgabe oder Frage an
Jeff". Before the first message: one calm line and one sentence above the composer, nothing else. A report from one of
its sessions is one quiet line on the agent's side (`.rd-rep`: a turn-arrow, the session's name 12.5/500 `--ink2` as a
link, what it did in `--ink3`; a failed queued start in `--st-err`), never the raw block. The right column is wider than
the context column (`clamp(320px, 30vw, 440px)`, about 432px at 1440; 320px from 900 to 1100px) with three tabs as soft
pills, "Sessions", "Artefakte · N" and "Kontext". It belongs to the view (Alex, 23 Dec: "Das ist nur ein Chat"): beside
the conversation from 900px, on by default, its own remembered choice (`jeff.side.coord.off`; the other pages'
`jeff.side.off` never hides it); closed, the head shows a small button "Sessions und Kontext" on the right that opens
it; below 900px it is the sheet from the right. Artefakte: the Claude artifacts of every session of the project (the
coordinator and its Unter-Sessions too), newest first, a row each (document icon, title, kind · session, time); a click
opens it in the Browser beside the conversation, as in a session (29 Dec; without the Mac app like a link). A project without coordinator shows them as a card "Artefakte" under Projektkontext (five, then
"Alle N anzeigen"). Sessions lists Braucht dich · N, Läuft · N, Wartet · N (a clock, "Startet als Nächste …" / "Platz N in der
Schlange", an × to remove, "Höchstens N gleichzeitig" under it), Fertig · N (six, then "Alle N anzeigen"); each row is
mark, title (13.5/500), one line of its note or last words, time in mono. Kontext is the project's cards as in the plain
column, without a second card around them. A page without Ziel, Stand and Regeln shows its beginning as plain text, six
lines at most (no code, no Mermaid, no contact lines, no legend of markers, no heading without text under it). While
the page loads, the column says "Kontext wird geladen …" quietly, never an empty surface. **Einstellungen**: the project's
head with "Einstellungen", then rows of title (14/600) and one line of explanation (13.5 `--ink3`) with the control on
the right (switch; "höchstens N ⌄" opening a menu 1–5; "höchstens 1.500 Tokens" as plain text, not a control; "Öffnen"),
hairlines between rows, at most 800px wide. Switching off with tasks waiting opens a soft panel under the switch that
lists them and asks: "Jetzt starten und ausschalten", "Verwerfen und ausschalten", "Abbrechen". The offer on a project
without coordinator is one quiet line: "Kommen hier laufend Aufgaben an? [Koordinator einschalten]".

**Projektansicht (Alex, 22 Dec).** A project's own view: head "← Bereich · Projekt ⋯" with its counts, then Braucht dich
(the same cards), Läuft, Fertig (new answers first, then the last five, "Alle N anzeigen"), then Meetings when it has any.
A project with nothing in it is one quiet line ("In X ist noch nichts passiert …"), never a stack of "Noch keine …". The
right column starts with **Projektkontext**: Ziel, Stand and Regeln from its context.md (label 12.5/600 `--ink`, text 13px
`--ink2`, at most six lines each), then "Projektseite öffnen · context.md" (the note reader); while the page is still the
template one line says that Ziel and Regeln are missing. Under it **Gemerkt** (facts with `project: <folder>`), then the
usual cards. No "Koordinator" offer until it exists.

**Rechte Spalte wie die Projekt-Sidebar von Claude Desktop (Alex, 22 Dec; replaces the folds in the middle).**
Projektkontext, Eingang, Notizen, Gemerkt, Zuletzt fertig, Meetings and Dokumente live only in the right column of the
Bereich and the project view, never in the middle. From 1101px it stands beside the middle and the navbar's switch
turns it on and off (`jeff.side.off`); off is off. Up to 1100px it starts closed and the same switch opens it as a
sheet from the right over the content (`.rd-side-sheet`, the same floating card, a little more lift; the middle keeps
its width): the switch, Esc or a click beside it close it, focus goes into the sheet and Esc gives it back to the
switch, it slides in 16px over 180ms (none with reduced motion), and opening it is not remembered. A note or the
project page opens in it as in the column. The switch looks on exactly while the column is visible. In a project the
first card is Projektkontext, open. A click leaves no frame; the keyboard shows the ring of §6. In both: a card's count
ends on the edge of the times below it, every section head stands 8px above its first row, a row's time is a column of
its own (min 7ch, right-aligned) so "+N" before it holds its place. No tabs "Sessions/Kontext" until the coordinator.

**Projekt automatisch (Alex, 22 Dec).** The composer's project pill reads "Automatisch" with the spark icon; its menu
puts "Automatisch · nach der ersten Nachricht" above a separator and the projects. From the moment Alex sends,
his text stands in a quiet line above the emptied field with a spinner and "startet, ordnet zu …" ("startet …" without
"Automatisch") until the session opens. In the session head an automatic project is a calm button after the state: folder, name, "·
automatisch" in `--ink3` (`.rd-pauto`; the word drops when the head is tight, the tooltip keeps it), no new colour. Since
29 Dec every session with a project has this button: a click on the name leads to the coordinator (without one to the
project's page), the small arrow beside it changes the assignment, as does the session menu; the tooltips say which.
iPhone and iPad: the same pill and menu entry (sparkles); the head pill's subtitle is "Bereich · Projekt · automatisch",
a tap on the pill leads to the coordinator or the page, on the coordinator's own pill to the project's page (Sessions,
Artefakte, Kontext); the choice stays in the ••• sheet, under the same way in words (`Views/Wege.swift`).

**Bereich automatisch (Alex, 29 Dec).** Jeff's question stands in one quiet row on the composer's lane, right above it
(`views/AreaAsk.tsx`, `.rd-aask`): "Wohin gehört das?" in `--ink2`, then chips with the Bereich's swatch ("Bereich ·
Projekt" when he suggests one) and "Ohne Bereich" last. Chips are 28px with 40px to hit; wrapped lines keep 12px, so the
areas never touch. A long name is cut, the row never runs over. No card, no colour, no modal: the answer goes on above. The
same row says "Ausgeblendet, weil hier einen Tag nichts war." with "Wieder zeigen". What Jeff chose himself is the head's
`.rd-pauto` button with the spark icon and "Bereich · Projekt · automatisch"; its menu offers Bereiche, then projects
(the arrow beside it; the name leads to the coordinator or the project, without a project it opens the same menu). When the
head is tight the spark stays, not a second swatch beside the way back's. iPhone and iPad (`Views/AreaAsk.swift`): the
question above, 44pt capsules below it, between the pill and the composer, on the pill's edge; the head's subtitle says where it went, a tap
leads to the project (only a Bereich: opens the ••• sheet), which has "Projekt" and "Bereich"; "Ausgeblendet" is a group of the same sheet in Jeff's chat. A Bereich
set while the chat is open never swaps the chat or its half-typed words.

**Wegwerf-Chat (Alex, 29 Dec).** One small component (`views/Ghost.tsx`), all monochrome. The ghost button is 28px (40px to
hit) at the right end of the head of Jeff's page: an outline with eyes when off; on, filled with the eyes as holes on `--sel`.
While a chat is open it carries words: "Wegwerf-Chat offen", "Wegwerf-Chat wartet auf dich". Above the composer stands one
line on its left edge, "Wegwerf-Chat. Er steht in keiner Liste.", in the chat itself followed by "Behalten" and "Beenden"
(28px chips, the same row as Jeff's question about the Bereich). The field has a dashed 1px edge (`--ink3`, `--ink2` with
the cursor in it) instead of its ring. Hermes/T3 pick and call are gone while it is on. iPhone and iPad
(`Views/Ghost.swift`): a 44pt glass circle left of •••, filled with ink when on, a capsule "Offen" / "Wartet" while one is
open; the same line, 44pt capsules under it, the composer's edge dashed 1.5pt.

**Ein Wort für fertig (Alex, 19 Dec): „Fertig“.** An answered and a closed session both show "Fertig" with the same check;
"Erledigt" is only the name of the action that closes a session. The UX-Rundgang fails on "Erledigt" as a status.

**Session-Kopfzeile: ganze Breite (Variante A, Alex, 20 Dec).** The header spans the session column, 52px tall, 16px
in from both edges: way back, Bereich (at most 180px) and title on the left, the tools (Browser, Terminal: `--h-sm` 28px with a
40px hit area, 12px apart so the areas never overlap) and "···" on the right; messages and composer keep the 560px reading column. The status is quiet text (12px `--ink3`, the
spinner stays). Als erledigt markieren / Wieder öffnen live in the "···" menu, never as a visible button; status and
menu come from one derived state, so "Läuft" never shows beside Erledigt (while it runs, "···" is disabled). No
hairline under the header: while the chat is scrolled under it, it fades out over 12px (see "Spalten trennt Fläche"). Session header, a pane's head and
the side column's first head row share one 52px head and one centre line. The "···" menu opens in 120ms (fade, 4px
down), closes in 100ms (fade), right-aligned on its button, arrow keys move, Esc returns the focus to "···". Narrow (a browser or terminal pane beside it, ~380px): arrow and
swatch only, the status only as its mark in a 20px slot right after the title, one shape per state (blue ring Läuft, green check Fertig, filled amber dot braucht
dich, red "!" Fehler; the word as label and tooltip), the title (`--ink` 14/500) ellipsizes at its end (then the full title is its tooltip), "···" stays fixed on the right; 16px in on both sides.
Two groups (Alex, 21 Dec): breadcrumb left (list, way back, "/", title, status; 8px apart) and tools right (servers, panes,
"···"; 12px apart, `flex: none`, never wrapping); at least 16px between them; every control 28px tall. A running server
("Server läuft · 4480" with its 22px stop inside the pill) sits in the tools, never beside the status. Narrow: the server is
one pill button "● 4480", its stop in its menu. What gives way and in which order: next paragraph. The head is narrow beside a pane and
whenever it is under 560px wide by itself (navbar at 1100, a wide side list). iPhone: the same quiet status in the header pill, the ••• sheet
offers Anhalten (running), Wieder öffnen (closed) or Als erledigt markieren (`SheetAction.lifecycle`).
**Session-Kopf klappt per Messung ein (Alex, 23 Dec).** Nothing in the head ever runs past the chat column or lies on another
control, at any width. The head is the shared bar (§3 Spacing, rule 5) with its own steps (`views/headFit.ts`). It measures itself (on width, content and loaded font; no fixed widths) and
takes these steps in order until it fits: "· automatisch"; the Bereich's name (the swatch stays; without a colour only the
arrow); the project's name ends in "…"; status and pills in their short form; the project as its folder (name in tooltip and
label); servers, watchers and "Link im Browser" as their mark; 8px instead of 12px between the tools; the overflow menu; the
way back as its arrow. The title gives way last: ~20 characters while only words go, ~12 (104px) up to the last step, less only
when even that does not fit (300px). The **overflow menu** (chevron, "Mehr: …") replaces project, servers, watchers and
"Link im Browser" together, only when at least two of them are there (one alone is as small as the button); a 6px dot on it says
that something runs (green) or waits (grey). It works while the session runs; "···" stays locked then. Nebenbereich and "···"
always show. Every control is `--h-sm` (28px) tall, its hit area goes through `--hit-x`. Never `overflow: hidden` on the
column: it would only hide the mistake. `web/test/kopf.browser.test.ts` checks all of it before every deploy.
**Wächter (Alex, 22 Dec).** A watcher a session left waiting (a background worker that only waits for something, rule in
PRODUCT.md §8) sits beside the servers as the same pill: a ring instead of the green dot, "Wächter läuft im Hintergrund", its
22px stop inside. The stop asks first: the label turns into "Wächter stoppen?" and the square into a red 22px "Stoppen"
(radius 5 in the 8px pill); Escape, a click elsewhere or 5 s take the question back. Narrow: one pill "◯ Wächter", "Wächter
stoppen" in its menu. The session stays "Fertig" (no spinner, no "Denkt nach", no composer stop). **"Denkt nach" only during a
real turn of the agent**: when batch workers hold an answered session as "Läuft", the status pill says "Arbeitet im
Hintergrund" (its details name each worker in mono with its time) and the composer has no stop (each worker keeps its own in
the side column). iPhone: the same pill under the header pill (stop with a confirmation dialog), the same status pill, and no
Anhalten in the ••• sheet while only workers hold the session.

**Status-Pille (Alex, 26 Dec; `lib/statusPill.ts`, `chat/StatusPill.tsx`).** One pill right above a session's composer says what
goes on: what the agent does and for how long, what it waits for, what waits in the queue. It replaces the working line in the
chat, T3's queue block and the background line; nothing stands twice. Jeff's animated figure at the running turn stays, the stop
stays at the composer (once), questions and approvals stay their cards and are never repeated on the pill.
- **One pill, the most urgent state:** Limit erreicht → Unter-Session braucht dich → was der Agent tut → Wartet auf N
  Unter-Sessions → Arbeitet im Hintergrund → N Nachrichten warten → Branch gewechselt. The others count as "+2" and stand in the
  details in that order. Nothing goes on: no pill.
- **Look:** 28px (`--h-sm`), full radius, `--raise` with `--sbh`, 14px icon, word in 14px `--ink2` (the light band only while the
  agent works), time in 12px tabular `--ink3`. Colour only in the icon and only for Limit (`--st-err`) and "braucht dich" (`--st-need`).
- **Details in place:** a click opens a card over the pill (at most 380px, `--r-card`, `--pshadow`): running Unter-Sessions with
  title and time (a click opens one), queued messages with "Zurückziehen", workers, the reset, the branch. Esc, a click elsewhere
  or the pill closes it; it fades out as a whole.
- **It never moves the chat and never covers it** (Alex, 27 Dec): the pill (left) and "Zur neuesten Nachricht" (right, as high as
  the pill) stand in a row of their own between chat and composer (`.rd-dock`, 40px, always there). The scroller ends above that
  row, so nothing runs behind the pill in any scroll position; with the 4px in the scroller the last line keeps 44px to the
  composer. Scrolled up, the chat fades out over 24px at its own edge, at the end not at all (`--end-fade`, scroll-driven). No
  ground, line or blur behind the row. Only the details lie over the chat, because Alex opens them himself.
- **Only real data.** Limit from T3's `failure` or Hermes' error; the reset only when that text names it. Branch only when T3's
  checkout itself stands on another branch than T3 noted, and gone after "Ausblenden". A turn whose start is not loaded shows no time.

**Zwischenstände (Alex, 26 Dec; `lib/turnSum.ts`, `chat/Turn.tsx`).** The folded line over a finished answer says how long the
agent worked and how often it said where it stands: "2:40 gearbeitet · 5 Zwischenstände" (its texts between the steps; one:
"1 Zwischenstand"). None: only the time. Unknown time: "Gearbeitet", never a guess; a T3 thread whose beginning is not loaded:
"letzte 12 Zwischenstände". Open: one line each, clock time (only where the data has it) and first sentence, a click shows the
whole text under it. Tools and thoughts are one level deeper in one row ("12 Tools · 40 s nachgedacht"); without
Zwischenstände they open directly. A failed step shows "Fehler" on the folded line already.

**Sessionliste: Ordnung (web `lib/sessionOrder.ts`, iPhone `HomeStatus.lastActive`; Alex, 15 Dec).** A session's
activity is when its agent last did something (`activeAt`), else when its state changed (`stateAt`), never a sync's
`updatedAt` first. A main session counts its children: a parent whose worker just did something moves up. Main
sessions newest activity first, their children newest first too. Project groups sort by the newest activity of
their sessions ("Ohne Projekt" takes its place among them); projects without a session follow, most recently
changed first. In Jeff's main view the same holds within a rank (braucht dich → läuft → neu → gesehen).
**Reihenfolge friert ein, solange die Liste offen ist; Status ändert sich an Ort und Stelle** (Alex, 15 Dec: "the
left view reloads every time and the sessions change places"; `lib/stableOrder.ts`). The narrow list keeps its order
from the moment the split view opens until it closes (back to Jeff's main view or the Bereich): opening a session,
its "neu" going away and live updates (`activeAt`, a running child) change dot, ring and state in place, never a
row's place. A new session comes in at the top of its group; a closed or archived one leaves without moving the
rest. Switching sessions only changes the right side: the list stays mounted (scroll, unfolded "+N", hover stay)
and never replays the page's arrival (`data-arrive` only when the page changes, not the pane). Jeff's main view and
a Bereich's wide list hold their order while the pointer is over the list or it scrolls, and sort again a moment
after the pointer leaves. iPhone (`HeldOrder`): once Alex opens something from Home or a Bereich, its order holds,
so he comes back to the list he left; pull to refresh or the app going to the background sorts again. Measured by
`web/test/narrow.browser.test.ts`.

**btw einheitlich.** A side question always carries the grey `btw` badge before its title and never "/btw" in the
title, whichever way it came in (Jeff's `/btw` sets `side`; a T3 child started with "/btw …" only has it in its
title, which is cut off: `btwTitle`). Web and iPhone, in every list.

**Eingang: gelesene Antworten gehen (Alex, 22 Dec).** A session's plain answer leaves the Eingang once Alex has read it
(its end in view for 2 s, window in front, or he wrote to it; PRODUCT.md §8 "Gelesen"). It goes quietly when he leaves
the session, never while he reads, without a toast or hint, and it is not listed under Erledigt. Decisions (Freigabe,
Frage, Secret, choices) and fresh failures stay. "Als ungelesen markieren" sits in the session's menu (web: right-click
and the session's "…", icon `unread`; iPhone: the ••• sheet and the long press in a Bereich) for an answer that is read
or opened, and brings the card back. The main view below is not affected.

**Jeff-Hauptansicht (⌘J, `#jeff`; `views/Home.tsx`, Alex 15 Dec, Variante C).** Title "Jeff", the subtitle only
numbers (`N brauchen dich · N laufen · N neu`). One group per Bereich (something waiting first, then by last
activity; sessions without a Bereich under "Ohne Bereich"; a Bereich with nothing waiting, running, new or opened is not
shown). **Opening only takes away "neu"; only Erledigt removes** (PRODUCT.md §8): an opened answer stays as
"gesehen" until Erledigt, Archivieren or seven days without activity. Group head: name 14/600 `--ink`, then the count line 12px (only "braucht dich"/"blockiert" in `--blue`).
**One card per group** (radius 12, `--card-shadow`, `overflow:hidden`), the rows inside divided by a 1px `--hair`
drawn with `::before`, indented 14px. **Never a card per row**: separate row cards with `--ring` and a 6px gap
touched and showed notches at the corners (Variante C, Alex 15 Dec). 26px between groups, 8px head to card. Row:
min 44px, padding 0 14px, title `flex:1` with ellipsis (600 when it waits, else 500), **no preview text, no
Bereich chip**. Status 96px (14px icon box + word) and time 72px (mono, tabular, right, `nowrap`) are fixed, so
they line up across all groups. The counts ("3 laufen") are the rows that show that word, child rows included, so they match what Alex sees (web and
iPhone). Order: braucht dich → läuft → neu → gesehen (gesehen counts for the five rows, never in "N neu"); five rows, then "N weitere in <Bereich>"
(13px, opens the Bereich page); a running row never hides in "weitere" while there is room. T3 children of a
row (only waiting or running ones) sit under it, 36px, T3 mark at 30px, text from 54px. The title has priority:
the PR/branch meta 12px gives way first (shrinks 1000:1), in a card under 680px only its first part ("PR #1990"),
under 460px none; at least 12px from the status. Every cut is CSS ellipsis "…", never "..." built in code. Status words: amber dot + Freigabe / Frage / Blockiert / Braucht dich
(only what really waits, PRODUCT.md §8), ring + "Läuft" in `--ink2`, grey ✓ "Fertig" for an answer (new: title `--ink`; gesehen: title 500 `--ink2`, the same ✓, no dot). Text
on the stage (time, counts, "weitere", Fertig) is `--ink2`: `--ink3` is under 4.5:1. Cards and composer share
both edges; below the last card room the height of the composer (80px), so it scrolls up whole with its lower
corners, a 48px fade toward the composer and a 12px one under the title. On the iPhone the list keeps 120pt
below its last row, clear of the glass tab bar and the plus. Hover `--hover` (background-color
150ms), focus ring inset (`outline-offset:-2px`) because the card clips. Empty: "Hier wartet gerade nichts."

**One right edge for status, time and count in every row kind (rule; Alex, 15 Dec).** In a list (Braucht-dich
card, its child rows, project group head, session in a group, child row, erledigt, archiviert, the selected and the
hovered row; wide, narrow beside a session and in a narrow window) every row ends on the card's edge and keeps
the card's inner padding (`--row-pad-r`); flat rows get it as padding, never by running wider than the cards, so
the selection and hover fill are exactly as wide as a card. The time is a fixed column (`--col-time`, mono,
tabular, right-aligned), the status a fixed 92px column before it (`--col-stat`, left-aligned in its slot so the
icon and word of Frage, Freigabe, Fertig and a red state start at one x; `--col-stat-c` icon only; `--col-gap`
apart), both `flex: none`: never shrunk or cut, the title gives way with an ellipsis. Before the status, flat rows
and kid rows keep a fixed T3 slot (`--col-t3`, 30px), empty for a Hermes session; a kid row's T3 mark sits in that
slot on the right, not before its title. A row without a
status (archiviert) still has the time column; a row with a status always has the time after it. A group head's
name is `--ink` 600, its count and empty line ("Wartet oben auf dich.") `--ink2` (at least 4.5:1); the count ends
on the time column's edge; its "…" takes the count's place on hover, and every name has a 16px icon slot (the
folder centred in it, empty for "Ohne Projekt") so all names start at one indent. In the side column every section head keeps a chevron slot
(`--col-chev`), filled or not, so all counts share one edge, and the times of all sections end on one edge. Text
that does not fit ends in "…", never cut at the edge. One short date app-wide in lists and time columns:
`08.12.` (`lib/dates.ts`, `shortDate`; another year `08.12.25`), as on the iPhone. Check it headless at 1600 and
1100 wide, with a session open (narrow list), light and dark, measuring the edges, not by eye at one width.

**Thread pane (one pattern for lists that open threads):** a Bereich's sessions (and a Buzz thread moved
"in die Seitenspalte", see Buzz below) open the same way (`ui/Split.tsx`, `ThreadSplit`). The list stays and narrows to a 340px column
on the left, with the open row marked; the thread opens on the right with a visible close (×, "Schließen
(Esc)") and Esc closes it. A thread never replaces its list as a full page. The address keeps both
(`bereich:<id>|<session>`), so reload and back return to the same pair. Under 980px the thread takes the
whole stage and its close leads back to the list.

**Navigation (rule, Alex 9 Dec: "Ich komm von hier nicht zurück"):** every sub-view has one visible way one
level up, at the left of its header, and nothing more: no tabs, no full-width breadcrumb bar. An open session's
header always starts with the back button (arrow + swatch + Bereich name, "Jeff" for Jeff's own, "Buzz" in Buzz,
"Eingang" for a session with no Bereich), also in the thread pane and also while a browser or terminal is open
beside it; a click closes the session and shows the place it names. A session in the pane gets no extra ×: the
back button is its close. **One sidebar button (Alex, 21 Dec).** Never two sidebar icons side by side: the rail's own
button (`lib`: `ui/sideButton.ts`) does what the moment needs: "Liste zeigen" while a pane folded the list away,
"Session einblenden" in Browser-Vollbild, else it opens and closes the rail. Only without a rail (navbar on top,
Fokusmodus) does the session's (or meeting's, or the full pane's) head show its own sidebar button (`.rd-list-btn`). ⌘[ / ⌘] and the mouse's side buttons go back and forward through Jeff's views (the URL hash is the history);
the browser pane keeps its own arrows and its own history, the two never mix. Don't remove the back button "to save
room" when a pane opens.

**Sessions are private (rule).** A session's transcript shows only in Jeff. A session started from a
Buzz thread shows that thread as its source ("Thread in Buzz öffnen"), but nothing in the session view
posts there; the only way to write into Buzz is the Buzz composer, whose label names the channel or
thread before sending.

### Spacing

One scale and one set of roles for the web app and the iPhone (Alex, 23 Dec 2026). The values are in `tokens.css`; the page
"Abstände" in Bauteile shows them. The iPhone has the same names in `Theme.swift`: `--gap-icon` is `T.gapIcon`, `--s2` is
`T.s2`, the column edge is `T.pad`; the watch (`W.*`) and the Live Activity (`L.*`) mirror the steps they use.

**1. Scale:** 0 / 2 / 4 / 6 / 8 / 12 / 16 / 24 / 32 (`--s05`, `--s1`, `--s15`, `--s2`, `--s3`, `--s4`, `--s6`, `--s8`). 2 and 6 only
inside a component. 40 and 64 (`--page-m`, `--page-l`) only for a page's own edges and columns. Nothing else: a 10 becomes
8 or 12, a 14 becomes 12 or 16, by its role, never by rounding.

**2. The parent sets the distance.** Siblings are kept apart by `gap` on their container; a component has no margin
outside itself. Exceptions: `margin: auto`, a negative margin for a hit area or edge-to-edge content, the elements inside
rendered Markdown (`.rd-jt`, `.rd-note-md`, `.mo-text`, the mail summary `.mo-jsumt`, "Jeff fragen" `.mo-askturn`, a Buzz message `.bz-bubble` and its Canvas `.bz-cnv`, Fokus `.rd-fmd`, the
editable draft `.rd-ed`, a document `.rd-doc-read`, a meeting's answers `.rd-mt-md`).

**3. Roles.** Take the role's token first, a bare step only where no role fits.

| Role | Normal | Compact |
| :--- | :--- | :--- |
| Icon to its text | 6 `--gap-icon` | |
| Dense group (composer controls) | 4 `--gap-dense` | |
| Group | 8 `--gap` | |
| Groups in a bar | 12 `--gap-bar` | 8 `--gap-bar-c` |
| Control, sides | 12 `--pad-ctl` | 8 `--pad-ctl-sm` (24 and 28px controls) |
| Row | 8 `--pad-row-y`, 12 `--pad-row-x` | |
| Card, inside | 16 `--pad-card` | 12 `--pad-card-c` |
| Card under card | 16 `--gap-card` | |
| Sections | 24 `--gap-sec`, large 32 `--gap-sec-l` | |
| Column edge | 16 `--pad-col` | 12 `--pad-col-c` |
| Session head, edge | 16 `--pad-head` | 16, never less |

**4. Heights and radii.** A height is an `--h-*` token (24 chip, 28 sm, 30, 36 bar, 40 comp, 44 row, 52 head), one height per bar.
Inner radius = outer radius − distance.

**5. Bars.** Every place in a bar is set by a class on the part itself; no broad selector like `> button`. Exactly one
named text shrinks. Every extra part has the steps full, icon, menu. Cutting off (`overflow: hidden`) is never the
answer to too little room. The shared bar does this (`Bar.tsx`, `.rd-bar`; Bauteile "Leiste"): the project page with
a coordinator and the meeting use `Bar`, the session head uses its measuring (`useBarFit`). It gives way in order:
the grey extra (`-sub`), the Bereich's name, the words of the extra parts, then their menu ("Mehr: …"); the title keeps
~20 characters first, 104px at last. A new head takes this bar, never its own.

**6. Registered exceptions.** Only these; a comment in the code allows nothing.

| Where | Value | Why |
| :--- | :--- | :--- |
| Navbar islands | 5 | radius 14 = 9 + 5 |
| Composer, one row | 5 | radius 20 = 15 + 5 (two rows: 23 = 15 + 8, on the scale) |
| `.nb-switch` | 3 | radius 10 = 7 + 3 |
| iPhone content edge | 20 | 16 + 4 (`T.pad + T.inset`) |

**Enforced.** `pnpm test` (`scripts/spacing`) reads CSS, inline styles and Swift, and the deploy's gate stops on every
violation that is not live already: off the scale, a raw number instead of a token (web and iPhone, with watch, widget and
Live Activity), a positive margin between siblings. Old ones may only go. `node scripts/spacing/report.ts` lists them per file.
This table and `scripts/spacing/exceptions.ts` must match.

**What stays on the iPhone.** Room for something that floats or stands beside it, not a distance between neighbours. The
check still counts these uses; a new measure needs a row here:

| Measure | Value | Why |
| :--- | :--- | :--- |
| `T.headRoom` | 72 | beside a chat's title without an avatar: margin 16, round button 44, 12 |
| `T.bubbleRoom` | 72 | the side a message bubble keeps free, so it reads as his or hers |
| `T.bubbleRoomBuzz` | 64 | the same in Buzz |
| `T.composerSide` | 36 | the composer stands in from the screen's edge (as in Buzz) |

System spacing of lists, navigation bars and sheets is left alone. The composer is 48 (radius 24 = 20 + 4), the tab
capsule and the plus 52 (44 + 4 all round).

**What stays on the web.** 11 values, each for a reason that is not the distance between two neighbours. The check still
counts them; the table and the code must match, use by use:

| Where | Property | Value | Why |
| :--- | :--- | :--- | :--- |
| `.mo-day` | `margin` | `var(--s3)`, `var(--s2)` | the mail's day pill sticks while its day scrolls: more air above, to the day before, than below, to its own mails; one `gap` cannot do both |
| `.rd-pane-term` | `margin` | `var(--s2)`, `var(--s2)` | the terminal is an inset (radius 10) in its pane, 8 from three edges; the pane's head above keeps the full width |
| `.rd-pane-web` | `margin` | `var(--s2)`, `var(--s2)` | the same for the browser's page |
| `.rd-side.ctx .rd-sc-mem` | `margin` | `var(--s1)` | a clamped note: padding would show a slice of the cut line under the "…" |
| `.jh-scroll` | `padding-bottom` | `80px` | room the height of the composer, so the last card scrolls up whole (Jeff-Hauptansicht, Alex 15 Dec) |
| `.jh-wrap` | `gap` | `26px` | between the groups of the Jeff-Hauptansicht (the same approval) |
| `.jh-row` | `padding` | `14px` | its rows, level with their hairlines (the same approval) |
| `.jh-kid` | `padding-left` | `54px` | T3 child rows: the text under the title, after the mark at 30 (the same approval) |

A measure Alex approved elsewhere in this file wins over these rules, except in Buzz and Kalender: there scale and roles
win (Alex, 23 Dec 2026). The Kalender's hour height and the place and height of its events are time, not spacing: an event
starts on its hour's line and is never taller than its duration (at least 22 on the iPhone, 24 on the web, 18 in Planen); its text gives way.

## 4. Colour

### Neutrals (light / dark)

| Role | Token | Light | Dark |
| :--- | :--- | :--- | :--- |
| Ground | `--ground` | `#f3f3f3` | `#141414` |
| Stage | `--stage` | `#ffffff` | `#191919` |
| Raised / inset | `--raise` / `--inset` | `#ffffff` / `#f6f6f6` | `#222222` / `#222222` |
| Field | `--field` | `#f3f3f3` | `#262626` |
| Ink (headings, body) | `--ink` | `#1c1c1c` | `#f2f2f2` |
| Ink 2 (meta, secondary) | `--ink2` | `#666666` | `#a8a8a8` |
| Ink 3 (time, muted) | `--ink3` | `#8c8c8c` | `#6c6c6c` |
| Hairline | `--hair` | `rgba(0,0,0,.08)` | `rgba(255,255,255,.09)` |
| Hover / selected | `--hover` / `--sel` | 5% / 5.5% ink | 8% / 7% ink |
| Primary action | `--prim` on `--primi` | ink on white | light ink on near-black |

### Meaning

| Token | Means | Use for | Never for |
| :--- | :--- | :--- | :--- |
| `--blue` (+ `--bluebg`, `--blueln`) | **Für dich / ungelesen** | unread marks in the navigation, question and approval card, links | focus, primary buttons, decoration, selection, a session's status |
| `--green` | **connected** | a live connection, a cron that ran | success banners, a session's status (`--st-done`) |
| `--red` | error, destructive, now-line | failed state, destructive confirm | warnings |
| `--old` (orange) | **waiting long** | people waiting long in Nach Personen | anything else |
| `--tint` (+ `--tint-line`) | **proposed, not yet his** | Jeff's draft, a changed value awaiting yes | finished content |

### Status (Alex, 21 Dec: "Farbe nur für Status und Bereichspunkt")

A session's state is its mark's shape **and** colour, at the end of its row, the same on the web
(`tokens.css` `--st-*`, used by `StatusLabel`, `StatusMark`, `RowMark`, Home's `.jh-s`, the narrow list and the
tree) and the iPhone (`T.st*` in `Design/Theme.swift`, used by `StatusLabel` and `StateDot`). Change them only there.

| State | Mark | Token | Light | Dark |
| :--- | :--- | :--- | :--- | :--- |
| Läuft | turning ring | `--st-run` / `T.stRun` | `#2563eb` | `#5fa0ff` |
| fertig (also neu) | check (narrow list: small dot) | `--st-done` / `T.stDone` | `#15803d` | `#4cc38a` |
| braucht dich, Frage, Freigabe, wartet | filled dot, its count | `--st-need` / `T.stNeed` | `#b45309` | `#f0a63a` |
| fehlgeschlagen, blockiert | ✕ / ! | `--st-err` / `T.stFail` | `#b5473f` | `#e0807a` |
| bereit | open circle | ink3 | | |

Every mark is ≥ 3:1 on the card (`#fff`/`#f2f2f7` light, `#191919`/`#1c1c1e`/`#222` dark); the amber and
green also pass 4.5:1 as count text. A read or settled row (gesehen, fertig, bereit, archiviert) shows its mark at
`--st-dim` / `T.stDim` (55 %), so a new answer, a running and a waiting row stand out. Only the mark (and its word)
takes the colour: never the row, the card, the title or a pill. The unread blue dot is not a status and stays.

**Bereich dot.** Every Bereich heading in a session list (Jeff's page and Home on the iPhone, the narrow list on
Jeff's page) starts with an 8px dot in the Bereich's colour (`areas[].color`, from `/api/config`); "Ohne Bereich"
takes `--st-noarea` / `T.stNoArea` (grey). The heading text stays ink.

### Bereich colours

Each Bereich has one muted colour (config `areas[].color`, else the palette `#64748b #b08a4f #5f8f6b
#8a6fb0 #b0763d #4f7d8f #a35f6f`). It is **identity, never state**. It appears as the swatch, the
work dot of a running session, and a 6–7% tint of the ground on that Bereich's pages. It never fills
a button, a card or text.

Brand colours exist only inside layer logos. A vendor's colour never becomes a UI colour.

Dark mode is a first-class mode, not an inversion: check every new screen in both, including the
Bauteile page.

## 5. Typography

- **UI:** Inter Variable. **Headings:** Geist Variable, 600, −0.02em. **Mono:** Geist Mono with
  `tabular-nums` on every time, count, date and ID.
- **Scale (only these):** 11 micro · 12 meta · 13 body · 14 UI · 20 title · 30 hero.

| Role | Size / weight / colour |
| :--- | :--- |
| Greeting, page hero | 30 / 600 Geist / ink |
| Page title | 20 / 600 Geist / ink |
| Card and row title | 13 / 500 / ink |
| Body, drafts, messages | 13–14 / 400 / ink90 |
| Area line, meta | 12 / 400 / ink2 |
| Time, section label | 11–12 / 500 / ink3 |

Weights are 400, 500, 600. No bold 700, no all-caps labels, no letter-spaced headers. Truncate with
one-line ellipsis in rows; never let a title wrap a row taller.

### Icons

Hugeicons, Stroke Rounded (`@hugeicons/core-free-icons` with `@hugeicons/react`), the same set as the earlier
apps. 16px, stroke 1.5, `currentColor`, through `<Icon name>` in `ui.tsx`; that map is the only import of
the icon package, one glyph per meaning. Real products keep their own logos (`Logo`), never a Hugeicon.

## 6. Shape and depth

- **Radii (outer = inner + gap):** 6 tile · 8 control · 12 card · 16 stage · 20 window and Fokus ·
  full for pills, avatars and the composer.
- **Heights:** 24 chip · 28 small control · 30 control · 36 bar · 40 composer · 44 row · 52 head. Hit areas at least 28px, even
  when the glyph is 14px.
- **Depth:** cards use `--card-shadow` (a 1px ring plus soft shadow), not borders. Hover lifts with
  `--sbh`. Floating layers use `--pshadow`. In dark mode depth is the ring; shadows barely show.
- `backdrop-filter` only on the stage sheet and the surfaces floating on the ground (rail pills, a side
  card beside the sheet) when a background is set, and on the veil, panels and sheets with the Aussehen surface "Glas". Never on cards
  inside the content.
- Over a still background (picture, wallpaper, halftone; not a video) the sheet, the side card beside it and the
  rail pills show the background **blurred once** (Background.tsx → `--bgb-sheet`/`--bgb-card`, a fixed layer
  under their own veil) instead of a live `backdrop-filter`, which the GPU redoes on every frame anything moves.
  Same blur, saturation and veil; screenshots differ by under 1/255 on average. Bars with content scrolling under
  them (the composer, Mail's dock) and opened panels keep the live blur.

## 7. Motion

- Two durations: `--d1` 150ms (hover, press, small state) and `--d2` 300ms (panels, Fokus, list
  moves). One easing: `--ease` `cubic-bezier(.2,0,0,1)`.
- Motion explains a change of place: a card growing into Fokus, an item moving to In Arbeit, a panel
  sliding in. It never decorates.
- **Nichts springt (Alex, 26 Dec).** Content opens, closes and changes its state in place. What comes and goes over or under a
  text the eye rests on has its room beforehand (the status pill's strip) or lies over it (cards, menus); where a list must take
  a line above the pointer, its scroll position makes up for it. What disappears fades out with its frame, as one piece
  (`--d1`), never the content first and an empty box after. With `prefers-reduced-motion` it only fades. No endless repaint:
  what runs forever moves by transform or opacity only.
- **Nor does a chat (Alex, 29 Dec: it scrolled up while Jeff worked).** At the end it stays at the end. Scrolled up, the
  paragraph he reads stays where it is, whatever happens above or below it; if that very line folds away, the next one in view
  stays. Only his own scrolling, sending a message and the button to the end move it. Where the page gets too short for his
  line, empty room holds it. Web: `lib/stand.ts`; iPhone and iPad: `Core/ChatFollow.swift`; nothing else scrolls a transcript.
  Messages are named after their content (`lib/chatKeys.ts`, `Core/ChatNames.swift`), never numbered: numbers shift.
- Endless motion (spinner, status pill, Jeff) only while it shows something, and cheap: the "Läuft" ring
  turns in 24 steps a turn (~22 frames a second, 15° steps so it still reads as turning forward); a session
  that already turns in its list row and status pill shows the ring standing still elsewhere (`Spinner still`,
  one spinner per session); the pill's light band moves by transform only.
- Pressed controls scale to 0.96. Toasts rise and fade.
- Arrival (taken from the Ribbon site): when a page opens it rises 8px and fades in (400ms); the pieces of
  its column rise 10px from a 4px blur, 60ms apart, at most six (`--ease-out` `cubic-bezier(.2,.9,.2,1)`).
  Blur only on these small pieces, never on the whole page or the background.
- Floating shell surfaces carry a 1px glass rim: a light gradient from the top-left edge, 70% in light,
  18% in dark.
- Status motion (after Diri, Alex 21 Dec; web and iPhone alike):
  - **Freigabe-Atem**: what waits for Alex (braucht dich, Freigabe, Frage; the rail's dot) breathes, 5.2 s a breath
    from full to 55 % and back, the mark only (opacity, compositor), only while it waits.
  - **Streaming-Weichmaske**: while an answer streams, the last ~80px of its last line (iPhone: last 14 characters)
    fade in; above and below stays plain; off after 0.4 s without new text and when the answer is complete.
  - **Status-Zeichen**: when a row's own status turns from "Läuft" into Fertig or Fehlgeschlagen, the ring's nine
    dots gather into the middle (0.26 s) and the result swells in from 0.22 s (scale .25 → 1, 4px blur → 0, 0.30 s),
    0.52 s once; never when a list first appears.
- `prefers-reduced-motion: reduce` turns transitions into fades and freezes the Jeff avatar in a still
  pose; the three status motions are off (marks stand still).

### Jeff avatar

The approved 3D Jeff (`jeffAvatar.ts`): white hat, slim band high on the head, crown wider than the
head, hat not tall, head opaque. Sizes: 76/56 in the rail, 28 in threads, larger in the greeting.
Modes: idle, work (a session runs), need (something waits for Alex), done (a short hop when the count
goes down). At most four figures animate at once; in a thread only the newest Jeff group is animated.
**Jeff ist immer die 3D-Figur (mit weißer Mütze); kleine Stellen zeigen ein Standbild davon, nie eine eigene
2D-Zeichnung** (Alex, 17 Dec 2026). Where a small static mark is needed (launcher rows, 16px tiles) and while the
figure has not drawn, `JeffStatic` shows a picture of the figure in its resting pose, light and dark
(`web/src/ui/jeff-still-*.png`, rendered from `jeffAvatar.ts` by `scripts/jeff-still.ts`; render it again after
changing the figure).

Cheap at rest (Alex, 17 Dec 2026; the figure used to keep the GPU busy all the time): same look, same
springs, but at most 30 frames a second (like the iPhone), and **rest is stillness**: once the motion has died
down (under a quarter of a device pixel) the figure paints one last frame and stops until its next gesture.
Idle looks around every 3.5–6 s (was 1.3–2.5 s) and no longer "breathes" (a 1% squash, invisible at rail
size); "braucht dich" nods every 4 s (was 2.4 s) and stands still in between, the blue dot stays; "work" keeps
moving at 30 fps. It pauses while the page is hidden, the window has no focus, the figure is off screen, or
reduced motion is on. An animated figure under 100px draws into its own WebGL canvas; the pixels are those of
the old code (web/test/avatar.browser.test.ts).

**iPhone (Alex, 17 Dec 2026):** the same figure, no drawing of its own. Live places (Home's head line 36pt beside the count line, since the space audit of 20 Dec; the chat
head, the Eingang greeting, a running turn) use `JeffAvatar` (`ios/Jeff/Design/JeffAvatar.swift`): `jeffAvatar.ts`
itself, copied by `ios/scripts/sync-avatar.sh` to `Resources/Avatar/jeffAvatar.js`, in a small transparent web
view (`avatar.html`), modes idle/work/need/done and the blue dot for need; all such views share one web process,
rest is stillness as above, paused off screen, in the background and with Reduce Motion. Small places (tab,
pill, lists, message avatars, source tiles) use `JeffFace`: the still as asset `JeffStill` (64pt @2x/@3x, light
and dark, rendered by `scripts/jeff-still.ts`), which also stands in until the live figure has drawn. After
changing the figure run both scripts.

**Apple Watch (Alex, 22 Dec 2026):** the same figure as image sequences, since watchOS has no web view:
`scripts/jeff-watch-frames.ts` runs `jeffAvatar.ts`'s own brain and springs (seeded, so reruns match) and writes
PNG frames at 15 fps (`ios/JeffWatch/Frames`: idle and need at 32pt for the list head, idle and work at 84pt for
the call; identical rest frames stored once, about 1 MB) plus the complication's two stills. The **orange hat**
(`#f0a63a`, `T.stNeed` dark) and the lifted-hat pose exist only in these watch assets; the figure, icons, favicon and
avatars on web, Mac and iPhone stay as they are. Reduce Motion and the dimmed wrist show a still. Run the script
after changing the figure.

## 8. Components

Use only what `ui.tsx` exports. Their rules:

| Component | Rule |
| :--- | :--- |
| **Button** primary | Ink fill. At most one per card or view. Labels are verbs. |
| **Button** secondary / quiet / small | Secondary for alternatives, quiet for Abbrechen, small (`eb`) in card feet. |
| **IconButton** | Always with `label` (tooltip and aria). 28px hit area. |
| **Chip** | Filters and quick asks. Only where they fit the item's kind. |
| **Tag** | Bereich or meta label with swatch; harness and model only inside a session. |
| **Field** | Labels above or as placeholder; focus draws a 1px ink ring on the container. |
| **Composer** | One shape everywhere: 40px pill, field, mic (voice input), round send. No other composer. With pickers it takes two rows: the field on top, below one toolbar in two groups. Left: `+`, project pill. In the Mac app `+` opens a small menu (Datei anhängen …, Zwischenablage-Verlauf ⌘⇧V) instead of a second, unlabelled clipboard icon; a composer without attach keeps a labelled clipboard button. Right: model pill (Hermes/T3), mic, send. Send always sits bottom right. The same padding on all four sides (8px), and the corner is concentric with the controls (radius = 15 + 8). Every control is 30px high: pills, `+`, clipboard, live, mic and send, the round ones with a 30px hover surface. One fixed gap (4px) between controls. The toolbar never wraps. When room runs out, one step at a time: first the model pill keeps only its icon and chevron, then the project name ends in … (CSS ellipsis, at least about 12 letters, full name in `title`; "Ohne Projekt" is never shortened), last the project pill keeps folder and chevron. Every picker is one button with one background (12px `--ink2` on 6% ink, 8px side padding, icon, label and chevron 6px apart); hover and focus sit on that button only. The left group never gets narrower than its controls, so no pill ever slides under another. Icons and placeholder use `--ink2` (icons ≥ 3:1, text ≥ 4.5:1). Send is full `--ink` when there is something to send, otherwise a faint disc with an `--ink4` arrow and not clickable (light and dark). The placeholder names the recipient ("Nachricht an Jeff", "· Projekt" only when one is picked). Styles: `components.css` (`.rd-pill`, `.rd-cbar`), `views.css` (`.rd-hpick`), fitting: `useComposerFit` in `ui.tsx`. |
| **Card** | Head (44px: layer logo, title, area line, time), body (the prepared content), foot (main action, then Später, Erledigt as icons). Done cards fold into one line with the outcome. |
| **Row** | Logo or avatar tile, title, area line under it, optional right meta. Selected = `--sel`. |
| **Status** | `Dot` grey Ruhe · `WorkDot` in Bereich colour, pulsing, Läuft · blue Braucht dich · green Fertig. |
| **Switch** (`.rd-sw`) | On and off apart at a glance (Alex, 23 Dec): on is a track filled with `--ink` and a knob in `--stage`, off an empty `--soft` track with a hairline and a white knob, light and dark; never blue (colour is status). It flips on the click and the save runs behind; a failed save puts it back and says why under it (`role="alert"`), never only a toast. iPhone: `InkSwitch` (Theme.swift), the same. |
| **Segmented / Tabs** | Segmented for a setting (Solide / Glas / Klar), Tabs for a view switch (Nach Dingen / Nach Personen). Segmented: 30px, radius 10, 2px inside, buttons 26px radius 8. An idle tab is `--ink2` (at least 4.5:1 in light and dark), never `--ink3`. |
| **Menu** | Popovers with swatches, check for current, shortcut on the right. An action row in a choice menu ("Neues Projekt") sits in its own foot under a separator: `plus` in the icon column, label in ink2, no check; a click turns it into a `Field` in place (Enter makes, Esc cancels only the field). A long list scrolls above the foot, which stays. |
| **Toast** | One line, one action, usually Rückgängig (Eingang actions). The app's own message (`eingang/EinToast.tsx`: "Verschoben nach …", errors, Rückgängig) shows once on every view, above the composer, never on it. Sends go out at once: no toast while they go out, only "Nicht gesendet – nochmal?" when one fails. |
| **Kbd** | Shortcut hints, mono. |
| **LinkButton** | Text action; `↗` when it leaves the current view or the app. |
| **Logo** | The real layer logo, grey at rest. |
| **Tooltip** | One global tooltip layer (`Tooltips`); new UI uses it instead of `title` attributes. |

Every component has five states: Ruhe, Hover, Gedrückt, Fokus, Aus. A new component is not done
until Bauteile shows all five in light and dark.

**Composer variants (17 Dec, parity with the Glass reference).** The main composers (Übersicht, Bereich, Session)
always take the two-row shape (`stack`), also without pickers: field on top, toolbar below (`+` left; mic and send
right), as in the reference's home composer. `variant="inline"` is the compact pill inside a card (Steuern): 40px,
`--raise` with a 1px hairline instead of the float shadow, fully round, Alex's avatar left of it, no mic and
no status line, send inside on the right; Alex's avatar is 26px with an 8px gap, so the pill starts on the card's
text column (faint disc when empty, ink when there is text). A `token` ("@Jeff") stands
in front of the text in `--mention` as text colour only, never a chip; Backspace at the very start removes it as a
whole. Fokus' composer floats over the margin thread: centred, at most 560px, `--raise` with a soft shadow, the
thread fading out under it, growing to about six lines; asking Jeff it says "Antworte, um Jeff zu steuern …". All
variant styles live in `composer.css`.

**Anruf (28 Dec; `CallBar.tsx`).** The phone (36 px icon, "Jeff anrufen") stands right of the search in the navbar's
middle island, at every width; while a call runs it lies down, reads "Auflegen" and has the `--sel` ground. The call itself
is one bar, app-wide, never in a composer: an island of 44 px under the navbar, centred, at most 560 px (radius 13 = 9 + 4,
`--float`). It stands in the page's flow, so the page starts under it and nothing is covered, also with the transcript open
and in Fokusmodus. Left the five bars and one word (Verbindet …, Hört zu, Jeff denkt nach …, Jeff spricht, Stumm), then
"Gespräch öffnen" (once a session exists) and the chevron for the Mitschrift; right Bildschirm teilen, Stumm, Auflegen (the
one red button). On = filled ink (Teilt Bildschirm, Stumm). An error is red words with "Schließen", on every page until
closed; "Gespräch beendet" goes by itself after 4 s. On a phone or touch screen the call is fullscreen (`.rd-livefs`) with
one more button, the chevron at the top, that makes it this bar.
While Jeff's window is not in front (Mac), the same call shows in a small floating panel (`app/callpanel.cjs`): the bars and
the state, then Teilen, Stumm, Auflegen, nothing else (radius 20 = 10 + 10, on = filled ink, an error red words). It never
takes the keyboard focus, is dragged by its ground, keeps its place, and goes when Jeff comes to the front or the call ends.

**Bildschirm teilen (GPT Live, 28 Dec).** One button in the call's bar, left of Stumm, from the moment
the call stands: "Bildschirm teilen" (quiet, icon and word); while sharing the same button is filled ink, "Teilt
Bildschirm ×", and a click ends it. No preview, no second surface. While macOS' picker is open nothing changes, so a click
asks again. A cancelled picker says nothing. A refusal is one calm `--ink2` line under the head (never red: the call goes on)
with "Einstellungen öffnen" in the Mac app and ×. No button at all where the call or the browser cannot share. On touch
(`.rd-livefs`) it is a round button between Stumm and Auflegen, and the top line says "Bildschirm wird geteilt".
On iPhone and iPad (`Views/LiveCall.swift`) the round button is the camera (`video.fill`), filled ink while it is on, and the
top line says "Kamera wird geteilt". The one extra surface is the preview over the state: 150 x 200, radius 24, a 1 px
outline, the switch to the other camera in its corner (32 pt to see, 48 pt to hit). A refusal or an error is the same calm
line under the state, with "Einstellungen" or "Schließen".

**Steuern (17 Dec).** Jeff drafts, Alex steers: every Eingang card that waits for Alex's answer (PRODUCT.md §7
"Antwortentwürfe") carries Jeff's reply draft under the dashed line, and every card with a draft (Jeff's or one taken
over in Fokus) or waiting for one has "Steuern" (pencil)
in its foot after the main action. Until the draft is there, its place under the dashed line holds one quiet line, Jeff's
face and "Jeff entwirft eine Antwort …" in the fading pulse (no spinner); after a failure a secondary "Entwurf schreiben"
button with "Ging nicht: …" in `--ink4` beside it. Steuern on a card without a draft asks Jeff for one and opens the field
at once: Alex can type, the placeholder says "Jeff entwirft zuerst eine Antwort …", and a send waits for the draft.
Senden stays off (PRODUCT.md §10): there is no send button for a draft. It turns the buttons into the inline composer with "@Jeff" and "Sag Jeff, was er
ändern soll …", focused. Enter sends, Shift+Enter breaks the line, Esc or a click outside closes; typed text is
never lost (kept per item, also over a reload), only a send empties it. A send goes the Fokus way (`focSay`,
POST /api/ask, one chat per item, the same thread Fokus shows). While Jeff works the card shows one quiet line
("Jeff schreibt um …", the fading pulse, no spinner). Each round stays under the draft as a comment ("Du · jetzt",
the text with the token); a rewrite replaces the draft in place, glows once in `--tint` and puts Jeff's line on
top of the card (his note, "Rückgängig"); an answer without a draft is Jeff's comment and the draft stays.
`--mention` is Jeff's own slate (`#4f6283` / `#9fb1cf`): identity, not "needs you", so the token is not blue.

**Formatierungsleiste (17 Dec).** An editable draft whose network carries formatting gets a toolbar under it:
Fett, Kursiv, Durchgestrichen, Link (⌘K, small popover), Liste, Code; ⌘B ⌘I ⌘⇧X ⌘K ⌘⇧8 ⌘E. 24px surfaces in a
40px-tall hit area, `--hover`, pressed `--sel` with `aria-pressed`, `role="toolbar"`. Icons `--ink3` at rest (≥ 3:1 in
light and dark, no opacity), `--ink2` while the draft has focus or the pointer, `--ink` on the hovered button. Mail, Buzz, tickets and notes get all six, WhatsApp no Link
(it has none), everything else no bar (`formatsFor`). Pasted text comes in plain. On the way out `draftOut` keeps
the marks: mail as plain + HTML part (`server/mail/compose.ts`, multipart/alternative), Buzz and tickets as
Markdown, WhatsApp in its own marks. The iPhone shows the marks but does not edit them (no clean list model in
SwiftUI's rich TextEditor; changes go through Steuern there).

**Done cards (checked 17 Dec).** A done card leaves the card column and stays as a grey row with its outcome in
the past tense ("Geantwortet an …", "Erledigt"), not as a folded card in place as in the reference; kept.

**Generative UI im Chat (22 Dec).** Directives in an answer never show as raw text, on every surface (chat,
copy, list previews, Eingang, Fokus, side questions, meeting text, T3). `::artifact{url title}` (and a line that is
only a claude.ai artifact link) is a card in the file-card shape (`.rd-art`, iPhone `ArtifactCard`): document icon
tile, title on one line with CSS ellipsis, a calm meta line "Dokument · claude.ai" in `--ink3` (tabular numbers),
`↗`; no accent colour. A click opens it in the session's browser area (iPhone: the system browser); "Link kopieren"
sits beside it (40px hit area). The share token `sk` is never shown, only in the opened link. One artifact shows
once per answer, also when a `::browser` row names it. Press: the card 0.99 (a wide surface), the copy icon 0.96,
iPhone 0.98; focus draws the ring on the card without moving it. `::preview{file="/abs.html"}` is the widget
(`.rd-wdg`, iPhone `WidgetBlock`): no frame or card of its own, the answer's ground shows through, the chat
column's width (at most 960px), its height follows the content (40–1200px, eased, no inner scrolling). Until it tells
its size a calm `--soft` ground stands there (6px corners like the frame), then the widget fades in; its first size counts
at once and is remembered per file, so opening the session again moves nothing below it. Widgets
write against `--foreground`, `--muted-foreground`, `--accent` (= `--prim`), `--border` (= `--hair`), `--card`
(= `--stage`) and get the app font; a theme switch reaches them live. An unreachable widget is one quiet line
"Name · nicht erreichbar" (`--ink3`), never an error box; it reads its file again once the server is back. Any other complete `::name{…}` line is a link row (with an
http(s) URL) or a quiet text line (`.rd-dnote`, `text-wrap: pretty`). While an answer streams, a half directive is
held back, never flickers in as text. Inside code blocks everything stays code.

**Known deviations (Dec 10, project menu "Neues Projekt").** The action row's label is ink2, not ink3: ink3
on the menu stays under 4.5:1. The session menu says "Neues Projekt …" (space before the ellipsis, like
"Aussehen …"). The in-place field (`AskField` in `ContextMenu.tsx`, a `ContextMenu` item with `ask`) is not on
the Bauteile page yet.

## 9. Patterns

**Rechtsklick (Alex, 22 Dec).** Jeff's own objects (session rows, the rail's Bereiche) open their own menu
(`ContextMenu.tsx`, it calls `preventDefault`, so no second menu appears). Everywhere else the Mac app shows the
native macOS menu (`app/contextmenu.cjs`): text fields, selected text, links, images, and free space in browser
tabs. Free space on the Jeff page shows no menu, never an empty one. Never draw an HTML imitation of the system menu.

**Session-Menü überall gleich (Alex, 22 Dec).** A session's menu is the same wherever its row is (Bereich list,
session tree beside an open session, Kontext column, the session's own Aktionen): "Projekt" with the projects of the
session's own Bereich (not the Bereich on screen), "Ohne Projekt", "Neues Projekt …" when that Bereich has a vault
folder (also with 0 projects; no vault and no project: no block), then "Verschieben nach". `sessionMenu` takes the
projects from the shared list itself (`projectsNow`), so no caller can leave them out; a menu opened before they
arrived fills in. A context menu taller than the window stays 8px inside it and scrolls.

**A Ding's life.** Open (card) → Fokus (card grows) → Erledigt (folded, outcome line, Wieder öffnen)
or In Arbeit (work dot, the session's latest line, "Zur Session ↗") → Braucht dich (blue, counts
again) → back with the result. Später hides it until 8:00 tomorrow; "N später" brings it back.

**Threads and transcripts.** Alex's messages are soft inset bubbles on the right. Jeff's are prose on
the stage with the 28px avatar beside the group. Tool calls and subagents are quiet one-line rows that
expand. Approvals and questions are blue cards with their two actions. For chat context (a Buzz
thread), show the last three messages and fold the rest behind "N frühere …".

**Module surfaces (Buzz, Mail, WhatsApp, Kalender, Browser, Terminal, Downloads).** These are Jeff
surfaces built from the component set, not the predecessor's pages with new colours. Anatomy:
- The stage shows one list column (Rows: logo or avatar, title, area line, time) and one reading
  area. No third column unless the Bento rule calls for it.
- Messages and mails read like threads above: no boxes around messages, avatars 26–28, meta in ink3.
- The composer is the Composer. Actions are the Card foot pattern.
- Unread and mentions that are Alex's use blue; everything else is ink.
- German copy throughout.
The current `legacy.css` / `restyle.css` mapping is a bridge so the old pages read as one app. It is
to be retired page by page as each module is rebuilt; do not add new rules to it.

**Buzz (Buzz look, Alex 22 Dec; `comms/buzz.css`, `BuzzSidebar.tsx`, parity list `docs/buzz-parity.md`).** A
deliberate departure from "one sheet" and "no boxes around messages", approved by Alex from drafts, so he need not
switch to Buzz Desktop. Jeff's colours and tokens, never Buzz's lime.
- **Sidebar as cards on the grey ground** (264px, 232px under 1200): a 36px pill search, then one card per place
  (radius 16, `--raise`, ring, 4px apart): Favoriten, Alex's groups (Buzz "Workspaces"), Kanäle, Direktnachrichten.
  Measured from Buzz: cards padded 4/8, 4px apart; rows 28px, radius 16, 14px; unread rows weight 700 with a quiet count; the open row filled `--prim`/`--primi`; muted rows ink3.
  A card shows 7 rows ("Alle anzeigen N" opens the full list, Zurück or Esc returns); unreads first by default.
- **The order is Buzz's own**, read and written as Buzz writes it (kind 30078, NIP-44 to himself), no Jeff store.
  Card height, folding and "Ungelesene zuerst" are only local, as in Buzz. Every change works three ways: dragging
  (rows onto cards, cards among cards; the target card gets an ink ring, the dragged thing half opacity), the
  right-click or ⋯ menu, and the keyboard (Shift+F10 or the menu key). Unreadable order: a note on top in plain words
  (the technical reason only in the server log), all writes off. A row's ⋯ is a round 24px button that takes the
  count's place on hover; a menu's note wraps (260px), never cut off.
  Buzz's old Solo groups are merged in as Buzz does (Solo first, then the team groups); only a Solo record Jeff
  cannot verify, or ids that cannot be merged, keep the order read-only, with a plain note. The open conversation
  never hides past a card's edge: it hangs marked as one more row under the last one (Buzz SidebarCardResize).
- **Conversation card** beside it, 8px gap, header 40px with a hairline. **Messages follow Buzz Desktop's own code,
  not a draft** (Alex, 22 Dec; measured values in `docs/buzz-parity.md` "Darstellung"): byline 12/16 (name 500)
  over the first bubble of a group; the 32px face at the TOP of that first bubble; bubbles 12/16 padding, radius 16,
  text 14/20, width by content up to max(60%, 100% − 104px); others left on `--field`, Alex right on `--blk`.
  Reactions inside the bubble (chips 24px without rim, count from two on, a smiley to add; bottom corners 24); the
  reply line without pill (faces 24px, "N Antworten", curved 2px line, dot when new); mentions as chips with face and
  name (no "@"), Alex's in blue; links with a small mark and cut in the middle (34 … 10), full address on hover and
  copy; plain web links get a small card under the bubble. The hover bar sits on the bubble's top right corner.
  The day is a 0.5px line with the label in the middle and never covers text. Header buttons are pills (round like
  every other Buzz surface). "Nicht verbunden" floats as a pill under the header and never moves it. The hover bar
  fades (120 ms in, 90 ms out); images and link-card pictures have a 1px 10% outline (black light, white dark).
- **Spacing** (23 Dec): Jeff's scale and roles win over Buzz's own numbers. A message is one stack with 4 between name,
  bubble, link cards and reply line; a new group starts 12 down, a follow-up 2; parts inside a bubble are 8 apart. The
  face is `--col-face` (32), the bubble starts one gap (8) further in. The day has 16 above and below, "Neu" 8. Rows and
  boxes are padded 8/12, dialogs 16, pills 8 or 12. Beside an open side pane the channel head has fixed steps: up to
  1200 the topic goes, below 1100 the faces (the count stays) and "Jeff fragen" becomes its icon.
- **History as in Buzz** (ChannelTimeline, JumpToLatestButton): older pages load as the reader nears the top and the
  message on screen stays put; "Anfang von #…" when nothing older exists. "Neu" (12px, Jeff blue, 1px blue lines)
  marks where unread began when the channel was opened and stays for the visit. Away from the end a glass capsule
  (28px, arrow 16, 12px label) sits at the list's bottom: "Zum Neuesten" or "N neue Nachrichten"; it enters from 2px
  lower, 0.97 and 2px blur.
- **Message actions as in Buzz** (MessageActionBar): the ⋯ menu (also on right-click) in groups with a line between
  them: Als ungelesen markieren, Erinnern … (Buzz's five times, the time quietly at the end) | Weiterleiten …, Text
  kopieren, Link kopieren | Bearbeiten, Löschen | Thread folgen, An den Kanal anheften. A pinned message carries a
  12px pin after its time; the header's pin button (only when something is pinned) opens the list as a popover. A
  forwarded copy is a quiet card in the bubble under the note; the forward dialog (460px, radius 24) names its
  target on the send button and says who will be able to read the copy.
- **"Jeff fragen" (`BuzzJeff.tsx`)** is a grey card (`--sel`, radius 32 = field 20 + 12) in the message column, 16px above
  the message field, at most 46% of the conversation (280px at least). The message list gives way first, then only the
  panel's conversation shrinks and scrolls (64px at least, the edge fades while more follows); head, quick questions and
  Jeff's field stay whole. Both fields grow to 120px, in a low window to 13vh, then scroll inside. Jeff's send button
  carries the spark and the name "Jeff fragen" (`Composer` `sendAs`), the one to the person keeps the arrow. A new
  question goes to the top of the panel's list; the page and the message list never move. The panel opens with the last
  chat of this place, also after a reload. Its ••• menu holds the rest and nothing else in the panel does: "Neu", "Als
  Session öffnen", then "Frühere Chats hier" (question, time quietly at the end). An empty panel with earlier chats
  adds one quiet line, "Zuletzt hier: …"; without earlier chats it looks as it always did. A chat Hermes no longer has
  says so in one sentence, with "Neu".
- **Nothing replaces typed text in a Buzz composer** (`lib/buzzDraft.ts`): Jeff's draft goes below it after a blank line
  (focus in the field, caret at the end, the same draft only once), a failed send comes back above it (the caret keeps
  its place) with attachments, mentions and channel links, also when its channel or thread is closed meanwhile. Field
  and store always hold the same, attachments included.
- **Typing as in Buzz**: people who type here float as a small glass pill just above the composer (three 4px dots
  pulsing over 1.4 s, "Mara schreibt"); agents at work show at the end of the list ("Kira arbeitet", face, dots)
  and as a 26×15 dots badge in their sidebar row. No motion under reduced motion.
- **Channel header as in Buzz**: after the title a hairline and the NIP-29 topic, quiet, one line, cut with an
  ellipsis, the full text as tooltip. Before the pin: three faces (20px, overlapping) and the count in a pill; a click
  opens the member list (people first, Alex tagged „Du“, agents last, tagged „Agent“). Managing members stays in Buzz.
- **Buzz composer formatting**: the composer has two rows (field on top, toolbar below, as Buzz). „Aa“ after the + shows
  nine quiet icon tools behind a hairline (Fett ⌘B, Kursiv ⌘I, Durchgestrichen ⌘⇧X, Code ⌘E, Codeblock ⌘⌥C, Link ⌘⇧U,
  Liste ⌘⇧8, Nummeriert ⌘⇧7, Zitat ⌘⇧9); the choice is remembered. The tools write Markdown, the field stays plain text.
- **Channels and DMs as in Buzz**: a round + (36px, like the search field) beside the search opens „Neuer Kanal …“,
  „Neue Nachricht …“, „Kanäle durchsuchen …“. The channel header's ••• holds Kanaldetails, Kanal archivieren …, Kanal
  verlassen …; leaving and archiving always ask in a dialog with Buzz's words. Dialogs reuse the forward dialog (radius
  24, 460px, fields on --field). An archived or not-joined channel shows a 48px bar in the composer's place.
- **Activity as in Buzz**: „Aktivität“ is a row (bell, 28px) in its own card at the top of the sidebar, with Buzz's
  count badge while closed. The list fills the reading column: filters in one wrapping row (pill tabs 28px, „Von“
  menu, „Ungelesen“ switch), rows 32px face, name 14/600, where and when quiet, one preview line, a blue 8px unread
  dot. On hover the time and dot give way to a check (mark read) and •••. A row opens its conversation in the side
  pane; Esc closes it. The Eingang stays Jeff's to-do list; Activity is Buzz's feed from the same read state.
- **Emoji and message kinds as in Buzz**: one emoji picker (336×380, radius 16, 9 cells of 32px, search on --field,
  category buttons, sticky section titles, the hovered name in a 40px footer) for reactions and the composer's ☺.
  Community emoji are pictures at text size. A Buzz message link is a chip „#kanal · Nachricht“. A reply also sent
  to the channel carries a quiet „Antwort im Thread“ line. Details messages show 4 lines fading out and
  „Mehr anzeigen“; diffs a mono block on --field with + green and − red; agent coordination at 72% opacity.
- **Saved as in Buzz**: „Gespeichert“ (bookmark) sits under „Aktivität“ in the same card; its badge counts what is
  due now. The page reuses Activity's frame: pill tabs with quiet counts and label dots (To-do orange, Nachfassen
  blue, Behalten purple), sections with a 13/600 heading and count, rows with a 32px done/restore button, a 32px face,
  three lines of text, the note quiet below, and at the right the label chip, the due chip (alarm icon when undated,
  the time when set, red tint when due) and •••. Deleting hides at once and offers „Rückgängig“ for 15 s.
- **Composer as in Buzz**: the field stays plain text (what goes out is the Markdown Alex sees); a mirror behind
  the transparent text draws the same characters: a mention as a chip (the fill drawn as a 2px spread, no padding,
  so no glyph moves; dashed outline when not notified: „@.“ or outside the place), Markdown marks in --ink3, bold as
  a 0.4px stroke, code on an 8% tint, links blue. People outside the place get a row above the field on --field
  (radius 14) with „Beim Senden hinzufügen“; the draft's page cards sit above it with a round × at the corner.
- **Profiles as in Buzz**: a message's name and face are buttons; pointing at one for 450 ms (or a click, or Enter)
  opens a 280px card beside it (`rd-pop`, radius 16): face 48 with the presence dot, name 15/600 (· Agent, · du),
  „Online“/„Abwesend“ with a small dot, the local time „13:53 Ortszeit · 6 Std. früher“ in tabular figures, the
  status in a `--field` box, the about (4 lines), then „Nachricht“ and quiet „npub kopieren“; on Alex's own card
  „Status setzen/ändern“ opens a dialog (emoji 52px + line, five suggestions, „Löschen nach“, „Status entfernen“).
  Presence on faces: a 10px dot at the lower right ringed in `--ground` (14px on faces from 40), green online,
  hollow away.
- **Thread titles as in Buzz** (its „Zeilen“ presentation): one 32px line per title, face 20, name 12/500 quiet,
  the title 13/500 with an ellipsis, „N Antworten“ blue, the unread dot, the time quiet at the right; hover tints it,
  the line opens the thread. A title row never joins a group.
- **Keyboard selection as in Buzz**: ↑ in an empty composer selects the newest message, ↑/↓ move, ↓ past the newest
  and Esc return. A selected message gets the app's focus ring (radius 14), a hover tint and its action bar, where a
  follow-up also shows its time. In a thread header „in #kanal“ is a quiet button (underline on hover) that goes to
  the thread's first message in the channel.
- **Canvas as in Buzz**: a document icon in the channel header, only when the channel has a saved Canvas. It opens
  in the side pane (the thread's place): title „Canvas in #name“, the Markdown at reading size (h1 20, h2 16, tables
  with hairlines, quotes with a 2px bar), a quiet line „Zuletzt gespeichert von …“. A thread takes the pane back, Esc
  closes. „Canvas ansehen“ in the channel menu opens it also when there is none (to start one). Under the title a bar:
  Segmented „Ansehen | Bearbeiten“ (only when Alex may write), „Versionen“, and while editing the source toggle and
  „Speichern“ (primary, off until something changed). Bearbeiten: the composer's formatting icons in one quiet row,
  „Entwurf verwerfen“ at the right; the field is a 12px-radius `--field` box with the composer's mirror technique at
  14/1.6 (marks quieter), focus ring 2px blue 40%. Markdown-Quelle: the same box in `--f-mono` 13px, no tools. A
  conflict is a red-tinted 10px box with the server's words and „Gespeicherten Canvas laden“. Versionen: rows of 36px
  (name, time in tabular figures right, „Aktuell“ as a small blue tag); a chosen one shows „Änderungen zur aktuellen
  Version“ as a mono line diff (removed red tint struck through, added green tint, unchanged quiet), then „Diese
  Version wiederherstellen“, which asks first.
- **Search as in Buzz**: ⌘⇧K (Buzz: ⌘K, which in Jeff opens the Eingang) puts the cursor in the sidebar's search field ("Suchen (⌘⇧K)"). Empty and focused, it
  shows Buzz's filter guide (operator in mono, meaning quiet, a click inserts it). Typing replaces the cards with
  Kanäle, Personen and Nachrichten. A message hit is two lines: face 24, name 13/600, where and when quiet, the
  snippet with the words underlined (Buzz MatchedLabel). Arrows move a selection shown as the dark row pill; Enter
  opens it.
- **Find as in Buzz**: ⌘F opens a 24rem glass bar 8px below the pane's top right (radius 20 around 16). All matches
  are amber, the current one stronger; "i / n" is tabular.
- **Composer completions as in Buzz**: one list above the field for "@" (faces), "#" (channels, "#" in the 20px
  slot) and ":name" (the emoji in a 20px slot, ":shortcode:" as the label); Tab or Enter takes it, Esc leaves the
  text. A channel link in a message is a quiet "#name" chip (fill `--hover`, radius 6, 500); one Alex cannot see
  stays grey text.
- **Merken as in Buzz**: a bookmark in the hover bar (filled while saved) and a 12px mark after the time, a
  filled bookmark or an alarm when the saved item has a due time. It is Buzz's own Saved list, so the message shows
  in Buzz under "Saved" too.
- **Media as in Buzz**: pictures and videos leave the text and sit in the bubble as one group: one alone up to
  360×320, several as Buzz's masonry (one row, or two rows of 119px with 2px gaps, at most 16 tiles, "+N" on the
  last). Files and voice notes follow as 58px cards (radius 18, 48px tile). Hover shows "N Bilder ausblenden"; the
  folded group is just that label and stays folded. A click opens the viewer (82 % black, the picture fits between
  header and the glass bar "‹ 2 / 5 ›", ←/→ page, Esc closes).
- **A thread opens as a sheet over the composer** (Buzz ComposerSheet: 8px around the composer, radius 33, head
  64px, at least 8rem free above, a scrim over the channel); its head has "In die Seitenspalte" which moves it to a pane on the right (360–540px), and back.
  The choice is remembered. A session started from the thread takes the pane.

**Kalender (Life OS look, Alex 21 Dec; `views/kalender.css`).** One panel: the head (title, ‹ Heute ›, the range;
right Tag/Woche/Monat as a segment, Planen, "+ Termin" in ink), a 44px chip row (calendars and Routinen as 28px chips with a
7px square, the sync dot, project filter, Raster/Liste), then the grid and a 308px side column split by 6% ink hairlines.
The grid: 24 hours at 72px, hours in mono 11 ink3 right in a 56px gutter, today's column faintly inset, the day number
of today in ink on white text (never blue), the now line red with its time in the gutter. Events are neutral cards
(`--raise`, 1px ring, radius 10) with a 7px square in the Bereich colour, title 500, time in mono ink3; no coloured
fills, no side bars; chosen = 1.5px ink outline. Routines are dashed rows with a grey square (a failed run: the
`--st-err` square). Jeff's suggestions and a new event's draft sit in the warm tint (`--tint`, dashed `--tint-line`).
Side column: the mini month (today in ink, the shown week as an inset band) over the inspector (44px head, a 36px icon
tile, rows with 15px icons, Teilnehmer with initials, the actions in a foot). Badges are neutral pills; a routine's
state is a status dot (`--st-done` / `--st-err`) with its word. The guest confirmation is a bar over the panel's foot.
Spacing (23 Dec): the panel is a sheet like Mail's and ends with the navbar, no margin of its own. Head 52 and chip row 44
with 16 at both ends, 12 between groups, 4 inside one; day heads 44; an event has 8 inside and 6 between square and title,
a routine and a suggestion the same (their dashed line lies on the card, so the squares stand in one line); rows of the
list 36 with 12 at the ends; the side column has 16. The hours, and an event's place and height, are time: 72px an hour,
2px above and below, 4px left and right.

**Planen (Kalender in Time-Blocking mode).** The same panel and grid look: the open work as a 264px column, the grid,
the 308px column, split by hairlines. The two kinds of time must never look alike: other people's events are hollow
(1px 16% ink outline, ink2 text, no fill); Jeff's focus blocks are the solid neutral cards with their Bereich's 7px
square and carry a small bell when they remind. Free time is a dashed outline with "frei · 1 h 30" top right in mono;
the hours outside the working day are a faint 135° hatch. Drop target: a blue 1.5px outline with the start time. A
block being written is at 60% with "wird angelegt …"; a dragged one lifts (`--float-shadow`). The lower edge's grip
shows on hover. The planned time per Bereich is a 4px bar per Bereich in its colour. The "Planen" button is blue while
the mode is on.

**Empty, loading, error.** Empty states are one sentence in ink2, centred in the column, with at most
one action. **Leerzustände, iPhone und Web (Alex, 23 Dec):** they start "Keine <Dinge>." ("Keine Sessions.",
"Keine Meetings.", "Keine Dokumente.", "Keine Notizen.", "Keine Änderungen."), never "Noch keine …" and no place
name; where that reads badly, a short "Nichts <getan>." ("Nichts gemerkt.", "Nichts kopiert.", "Nichts geplant.").
A helpful second part or button stays (what to do next, "Projekt anlegen", "Zusammenfassen"); "Nichts gefunden." for
searches and "Nichts wartet mehr auf dich." stay as they are. The Buzz views follow Buzz.

**Eingang-Karte, iPhone und Web.** A session card's title is the session's own name; what happened ("Antwort von
Jeff", "Jeff fragt", "Hängt fest", "Wartet auf deine Entscheidung", "Braucht ein Secret") is said once, in the card's
context line (T3: "T3 Code · …") and in the list row's line after the Bereich (`web/src/ui/eingang/model.ts`
`fromSession`, `ios/Jeff/Core/EingangModel.swift`). Loading uses the still Jeff or a quiet skeleton of the real layout, never a spinner in the
middle of the stage. Errors are inline where the action happened, in German, in red only for the
word that matters.

**Aussehen.** Background (Ohne, Verlauf, Papier, Nacht, own picture or video), halftone, surfaces
Solide / Glas / Klar, light/dark per place. The surface sets the frosted sheet and cards: Solide 72% with 20px blur,
Glas the chosen opacity and blur, Klar none (only what the guard needs). There is never one big frosted
area over the whole window. Halftone redraws wait until a slider rests and cap the dot count, so the app never stalls. The readability guard keeps secondary text at 4.5:1 by
raising surface opacity or switching light/dark, and says "Für Lesbarkeit angepasst". New surfaces
must read their colours from tokens so the guard and dark mode reach them.
**Bereich settings.** A Bereich's right-click menu in the rail opens "Einstellungen …" first, then
"Aussehen …". Einstellungen is the same floating sheet as Aussehen and holds the Bereich's logo (upload or
drop, PNG/SVG/JPEG/WebP/GIF up to 2 MB), its display name and its colour (the palette plus an own colour).
They are stored on the server (mini1 `data/areas.json`, `data/area-logos/`), so every device shows the same
Bereich; the config's label stays the key for the vault folder. A logo replaces the colour block wherever the
Bereich's mark shows (`Swatch` with `logo`: the rail, 24px round when collapsed and 18px open, the page
header at 24px, session rows, tags and area lines). It sits on a white tile with a hairline ring in both modes, never on the
Bereich colour, and without a logo, or when it fails to load, the colour block stays.

Aussehen is a side feature: no page header shows a button for it. It opens from a Bereich's right-click
menu in the rail ("Aussehen …", for that Bereich), from the user menu ("Aussehen …", for the place on
screen) and with ⌘, .
Aussehen changes colours and surfaces only. It never changes positions, sizes, paddings or the
shape of the rail or stage, so every Bereich has the identical shell.

**Dokumenten-Viewer.** A file is read in Jeff, never pushed into a save dialog. A click on a file card
in the chat, a row under "Dateien" or a Bereich's "Dokumente" opens it in the pane beside the session
(the same pane as browser and terminal, a doc icon in its switcher) or as the Bereich's thread pane;
where neither exists it slides over the page. Click = ansehen, the arrow on the card = laden (its own
hit area, tip "Herunterladen"). One quiet header row behind a hairline: file name (ellipsis, full path
on hover), Vorschau/Quelltext for Markdown, CSV and HTML, then equal icon buttons Kopieren (text only),
Herunterladen, Schließen; Esc closes. Markdown in the chat's type at 14.5px, max 72ch, front matter as a
small key/value block; text and code in monospace, wrapped; CSV as a plain table; PDF drawn with
pdf.js (pages under each other as wide as the pane, Kleiner/Größer in the header, text selectable, links work; what it cannot
open goes to Chromium's own viewer); HTML in a sandboxed frame (no scripts, no same origin); pictures and videos as they are. No
preview (docx, xlsx, zip): "Keine Vorschau für .docx" and Herunterladen. Text over 2 MB is not rendered.
iPhone: a tap opens Quick Look; Markdown opens in a sheet rendered like Jeff's answers (Quelltext,
Teilen).

**Stelle markieren (Alex, 26 Dec; `views/MarkLayer.tsx`, `lib/mark.ts`).** Beside a session a place in a picture, a PDF or an
HTML preview is marked like an area in the browser pane: the pick icon in the header or ⌘D, a frame (1.5px dashed, the
browser's blue), then the same popover ("Notiz dazu", Sammeln, ⌘Enter sendet), the same card in the composer ("Bereich
260×40", "Dokument · angebot.pdf · Seite 3"). The mode stays on for the next place; the wheel scrolls the file and the frame
moves along; Esc closes the note, then the mode, then the pane. The agent gets path, picture, page, the place in the file's own
units (picture pixels, PDF points) and the words there, fenced as untrusted; the note stays outside. The HTML preview stays
sealed, so only the Mac app can take its picture (no button in a plain browser) and the place counts from the visible part.
No composer beside it (a Bereich's documents, over the page): no button. Not on the iPhone yet.

**In die Nachricht ziehen (Alex, 26 Dec; `lib/drag.ts`).** Sessions and Unter-Sessions (list, Nebenbereich, side column), files
(cards and pictures in the chat, Dateien, Dokumente, Änderungen) and links (in answers, artifact cards, from any page) can be
dragged onto the open session, anywhere over its column. At the pointer a small chip with the name (28px, one line); over the
composer's pill one line, "Als Verweis einfügen" or "Als Datei anhängen", with a 1px ring: it lies over the pill, whose content
fades under it, so nothing moves (`Composer` `drop`, Bauteile "Composer, Ablage"). Dropped, it is a chip like a taken-over answer (kind, title, remove);
sent, a small outlined chip in Alex's message. No colour. A drop never sends. Click, right click, Buzz, Planen, dragged text and
Finder files stay as they are. New rows of this kind get `dragProps(...)`. Not on the iPhone (no list beside the session).

## 10. Accessibility

- Contrast: body and meta at least 4.5:1, large text 3:1, in both modes and on wallpapers.
- Every control reachable by Tab, in reading order, with the neutral ring. Rail exception: 1.5px,
  drawn on each item's own shape (inside full-width rows, a circle on avatars).
- Icon-only controls carry a label. State is never colour alone: blue items also say "Braucht dich".
- iPhone at accessibility text sizes (22 Dec): a row's state and time move under its title, so the title gets the
  full width (Alle `HomeRowView`, every `PlainRow`, the project row); a group head's count goes under its name. The
  bar and the plus stop growing at xxLarge, their menus do not (names wrap).
- Shortcuts: Esc closes the top layer, C opens Fokus on the current card, ⌘J opens Jeff. Show them with `Kbd` where they help.

## 11. Checklist for new UI

- [ ] Uses only tokens and `ui.tsx` components; anything new was added to Bauteile first.
- [ ] Spacing: a role token (`--gap-*`, `--pad-*`) or a step of the scale, no raw px; `gap` on the parent, no outer margin;
      one `--h-*` height per bar; inner radius = outer − distance; no exception outside the list in "Spacing".
- [ ] One main thing; one primary button; nothing on screen that is not needed now.
- [ ] Colour only for status (`--st-*`) and the Bereich dot; blue only for unread and question cards. Focus ring neutral.
- [ ] Shows the Bereich and the layer logo where it shows an item.
- [ ] Real data only; empty and error states written; no fixtures.
- [ ] German copy per `PRODUCT.md` section 9: no "!", no em dashes, verbs on buttons.
- [ ] Checked at 1440×900 and at 700px height, light and dark, with Tab, hover and pressed.
- [ ] Reduced motion checked if anything moves.
- [ ] Polished with `make-interfaces-feel-better` and the `better-*` skills (not `impeccable`).

## 12. iPhone (Buzz look, Alex 10 Dec)

**Startseite (Alex, 29 Dec: "Jeff aufm iPhone muss viel simpler werden. Claude ist da ein gutes Beispiel."; draft mj4;
`Views/Start.swift`, rules `Core/Tag.swift`):** the first tab says only what counts now.

- Top to bottom: the menu button (left) and the Wegwerf-Chat's ghost (right), the greeting (28 bold on the content edge),
  **at most one card**, one row "Heute", one row "Sessions", at the foot Jeff's field. Details only after a tap.
- **The card** (`StartCard`: surface, radius 24, 20/16 inside): what waits for Alex before an appointment before a Zusage
  (`Tag.block`). "Braucht dich": the session that waits longest, with its question's own answers as buttons (up to three
  short ones, else "Antworten"; an approval says "Ansehen", never a blind Erlauben) and "N weitere" (Eingang). An
  appointment counts now from an hour before it ("Jetzt", "In 20 Min"); in the evening "Wie war dein Tag?"; then a Zusage
  that is overdue or due today; a later appointment last.
- **Rows** (55 pt, one hairline): "Heute" says "1 Zusage überfällig" in `--st-need` at once, else the Zusagen, else the
  Termine; "Sessions" says "4 laufen · 16 neu" and opens the Seitenleiste.
- **Empty day:** only the greeting and "Heute steht nichts an, und auf dich wartet nichts." in the page's middle, field, navigation.
- **Blatt "Heute"** (`Views/Heute.swift`), as high as its day: "Dein Tag in einer Minute" (Anhören: the system's voice),
  Termine with "Fokuszeit für X? · Schützen" where a Bereich wants focus time, Zusagen (tick with Rückgängig, "Neu
  vereinbaren": a draft to copy or share, never sent), "Von Jeff erledigt" with "Stimmt nicht", the Kalender top right.
- **Feld** (`StartField`, the `Composer` in its start shape): one line at rest (56 pt, radius 28, 12 pt from the sides, on
  `T.lift` with a soft shadow); with the cursor or words the text on top over the whole width, up to six lines, below it
  plus, mic and Senden, right over the keyboard; the navigation goes while the keyboard is up. The plus is a system menu:
  Kamera, Fotos, Datei; Bereich ("Automatisch" or the pick), Befehle, Mit Jeff sprechen. "Bereich" opens **"Wohin damit?"**
  (`Views/Wohin.swift`: Automatisch, Ohne Bereich, each Bereich with its projects, search, new project); only a pick by hand stands
  as a chip in the field. On a Bereich's page the field writes there ("Neue Session in …"). None in Eingang, Buzz, Mail.
- Over the field Jeff's question **"Wohin gehört „…“?"** (`T.bluebg`, blue hairline) for the newest session he could not
  place; it goes while Alex writes.

**Seitenleiste** (`Views/Side.swift`): the menu button, "Sessions" or a swipe from the left edge; 85 % of the width, at most
360 pt, the page moves aside under a veil (tap, swipe left or VoiceOver's escape close it). Jeffs Chat, Kalender;
right under them, in sight without scrolling, the **Bereiche** (Alex, 29 Dec: "wie kommen wir zu den Bereichen/Projekten?"): the
name opens the Bereich, its own arrow (44 pt) folds its projects out under it, kept per device; a project opens its coordinator,
one without its page (as in the web). On the right the count of open sessions, or a dot and number in `--st-need` when something
there waits for Alex (its sessions and its items in the Eingang); "Ohne Bereich" last. Then Braucht dich, Läuft (Unter-Sessions
indented), Neu (four, then "N weitere neue"); "Weitere": gesehene, erledigt oder älter, ausgeblendet, each behind
one line. At its foot Alex's face (Einstellungen), the search (sessions incl. hidden ones, Bereiche, projects) and a black
round button for a new session (the field with the cursor in it). A session row is its title and its mark, nothing else.

The native app (`ios/`) follows the Buzz iOS app, not the desktop sheet layout. Tokens and fixed measures live
only in `ios/Jeff/Design/Theme.swift`, the shared chrome in `ios/Jeff/Design/Chrome.swift`.

- **Ground:** pure black `#000` (dark) / white (light), monochrome. Surfaces `#1c1c1e` (buttons, composer, cards,
  sheet), someone else's bubble `#262628`, tiles and groups `#2c2c2e`, hairline `#2c2c2e`, text white, secondary
  `#8e8e93`, a quiet (read) row `#c7c7cc`. System font with Dynamic Type (34 bold title, 17 semibold section, 17 row, 13 meta).
- **App frame on the overviews** (Jeff, Eingang, Buzz, Mail; Alex, 29 Dec; `Design/Bar.swift`):
  - **Head.** Left the round menu button (two lines, glass, 44 pt), beside it a Liquid Glass bubble with the page's title and
    its numbers from the shared count (`HomeStatus.parts`, what waits in the "braucht dich" colour) or Mail's folder; the start
    page has no bubble. Nothing on the right but the page's own button (the ghost, a project's "…"): no bell, no Kalender,
    no face. In a project a round glass back button takes the menu's place. A Bereich tints a soft glow from the top. The
    head stops growing at `.xxLarge`.
  - **Navigation.** At the foot Jeff, Eingang, Buzz and Mail (Alex, 29 Dec) straight on the page: no capsule, glass, line or shadow (Alex, 29 Dec:
    "Pille nur aufs ausgewählte Ding und der Rest sitzt seamless unten drinne"). Only the chosen symbol is filled and stands on
    a flat neutral pill (69 × 45, `T.chip`); even steps, at most 104 pt, the whole step is the hit area (at least 44 × 44). **Jeff is always his whole figure**
    (`JeffFace`), chosen or not, light and dark, never an outline or grey (Alex, 29 Dec: "jeff nicht schwarz weiß machen"); only the
    pill says that he is chosen. `NavBar.shown` lists the tabs. A blue dot on Eingang while
    something waits (VoiceOver: "Eingang, etwas wartet"). The page fades into the ground under it. 30 pt to the bottom edge
    over the home indicator, 8 on a phone with a home button. A tap on Jeff leads back to where he stood; the next to the start page.
  - **No second plus** (Alex, 29 Dec). What it did: Neue Session = the field or the Seitenleiste's black button; Neuer Voice
    Chat = "Mit Jeff sprechen" in the field's plus; its long press = "Jeffs Chat" in the Seitenleiste (and Siri's "Jeff fragen").
    Siri's "Jeff anrufen" starts a call at once, always without a Bereich; an open sheet closes first, a running call goes on.
  - **Where new things start.** "Automatisch" on the start page (Jeff sorts after the first message), the shown Bereich or
    project on its page, else Alex's pick. A voice chat makes its session only when Jeff first hears something (`NewTalk`).
  - Pushed screens (chats, full lists) have neither head bubble nor navigation.
- **Overview content:** the head's bubble names the page (no large title on the overviews), sections with a 17pt heading, plain 44pt rows with a 24pt
  icon column and no background, chevron or separator. Unread/waiting/working is semibold ink, the rest regular and
  quiet. No count badges in rows.
- **Clean-up rules (Alex, 22 Dec: "UI doubles … dirty parts"; components in `Design/Chrome.swift`, `Design/Theme.swift`):**
  - **Edges.** Page margin `T.pad` (16) for things with their own surface (cards, fields, glass buttons); everything
    else (large title, section headings, row icons, empty lines, the back chevron's glyph) on the content edge
    `T.pad + T.inset` (20).
  - **Head.** Nothing rests under a head's fade unscrolled: the content starts `T.headFade` below the head
    (`overviewHead`), on the four overviews the content is masked under the head so the Bereich glow runs through it.
    In a chat what scrolls under the head stays visible, blurred and veiled (as in Buzz), never cut by a solid band; the
    title pill under the avatar takes the width.
  - **One way back.** Every screen has exactly one back element: the round glass chevron in the head, also inside a
    page (a project back to its Bereich, before the project's bubble).
  - **Zeilen.** One row shape for a session from every way in (`SessionRow` on `PlainRow`; Home's card rows are
    `HomeRowView`). The runner appears once per row: its logo (`RunnerMark`); never also a `T3` / `Hermes` badge or
    "T3" in the meta line. `btw` and `Bot` are the one small tag shape (`MiniTag`).
  - **Unterzeilen.** A session row's second line is `[Bereich · ]time[ · last answer]` everywhere, parent and
    Unter-Session alike (`SessionRow.line`); the project chip goes before it only where the list is not the project.
  - **Status.** One mark (`StatusMark`, fed by `StatusLabel` for a session): icon and word, the colours of §4, a read
    row's mark at 55 %. At rest "Fertig" is always the check; Status-Zeichen is drawn from the clock, never left half
    played.
  - **Leerzustände.** The rule of §9 ("Keine <Dinge>.", or "Lädt …"), always `EmptyLine` (centred on a screen that
    is empty as a whole); on the iPhone no second sentence unless it is the one way on.
  - **Words.** "Fertig" is a status word, never a button: sheets close with "Schließen". A card's title is the thing's
    own name; what happened is said once, in its context line (§9 "Eingang-Karte").
  - **Tokens.** Text uses the Dynamic Type tokens (`T.meta`, `T.time`, `T.tag`, `T.toast`, …), radii `T.tileRadius`,
    `T.cardRadius`, `T.groupRadius`, `T.bubbleRadius`; a new raw `.font(.system(size:))` is for glyphs only.
  - **Never wider than the screen.** No `Spacer` between a stretching text and what follows it (it adds the stack's
    spacing twice and steals width): the text takes `frame(maxWidth: .infinity)`. No `fixedSize` word in a bar that
    must fit a small iPhone; the tab bar and the head stop growing at `.xxLarge`. The four tabs share one ZStack, so one wide
    view widens all of them.
  - **One count, one status.** Every list says a session's state with `HomeStatus.rowKind` (a running Unter-Session
    makes its parent "Läuft") and counts a Bereich with `HomeStatus.group` (child rows included); Home, Bereich and
    Projekt never disagree. Plural "laufen", singular only for 1.
  - **Kalender.** The hour column grows with the type size (`@ScaledMetric`); a number sits centred on its line and the
    first one shown is never cut, at the top and after the scroll to the current hour.
- **Overview size:** at most five rows per section (unread / waiting first, then the most recent), then
  "→ Alle anzeigen" pushes the full list with a search field. Buzz mixes all communities into Kanäle and
  Direktnachrichten; the community shows as a small grey label only when two names collide. The overview fits
  on one screen without scrolling.
- **Action sheet:** long press on a message or Eingang card, or the head's •••: a reaction row (five emoji and
  +), tiles on top, inset groups below, destructive in red; its height is its content. On a Buzz message the full
  Buzz set: Antworten, Link kopieren, Erinnern; Thread folgen; Text kopieren, Solo-Chat mit Jeff; Bearbeiten and
  Löschen (own messages, Löschen asks first). The chosen message is lifted above the sheet, the rest of the chat
  dims. Reactions under a bubble are chips; a tap toggles Alex's own.

- **Jeff's head in his own chat:** the live Jeff (the same figure as on Home, `JeffAvatar`, 62pt) stands free
  above the title pill, in the floating head so it never scrolls; its mode follows the chat (work while he
  answers, done for a moment after, need while something waits for Alex, else idle); a tap makes him react.
  One web view per screen: the empty chat has no second figure. Sessions with a Bereich keep their tile.
- **Status-Pille** (Jeff chat, Hermes and T3 sessions, side questions; `Core/StatusPill.swift`, `Design/StatusPillView.swift`):
  the web's pill with the same states, order and words, in glass, 28pt, in a strip of 36pt (`T.pillStrip`) that a session
  always keeps free above its composer; so it comes and goes without moving a line. The transcript ends above that strip
  (`chatFoot`, a 16pt fade), so nothing runs behind the pill or the composer in any scroll position. Who stands at the end stays there when the
  keyboard comes, the composer or the text grows, steps fold (`Core/ChatFollow.swift`, every chat and Buzz); only a
  gesture of Alex's stops that, and who scrolled up keeps his line. A tap
  opens the details as a popover at the pill (an Unter-Session opens, "Zurückziehen" takes a queued message back). It
  replaces the working line and the background line; at Jeff's running turn only his live face stays (26pt, `WorkingFace`).
  Words: `web/src/lib/working.ts`, mirrored in `Design/Working.swift`; Hermes' live status comes as `session.activity`.
- **Zwischenstände** (`Core/TurnSum.swift`, `Design/TurnFold.swift`): the folded line over a finished answer as on the web, for
  T3 and Hermes (`GET …/messages?steps=1`). The line may take two lines beside "Fehler"; everything else is one line.
- **What Alex sent never leaves the transcript** (every chat on the iPhone; `Core/SentNow.swift`): the bubble stands from
  the tap on Senden until the stored message takes its place, however long that takes (Hermes stores a message late, and
  one sent into a running turn only after it), also after leaving and coming back, a reconnect, or the same words twice.
  Until then the page looks again every 2 to 20 s and moves nothing meanwhile; the stored message keeps the bubble and
  its picture, so nothing flickers. Only a failed send takes it away, and then the words and files are back in the
  composer. A slash command has no bubble. His answer to a question stands in the transcript too.
- **A transcript opens at its end** (Jeff chat, Hermes and T3 sessions): the last eight turns are always laid out, only
  older ones lazily (`TurnRows`). With all of them lazy the page often opened empty, nearly always at large type sizes.

- **Diktieren** (Alex, 28 Dec; `Core/Dictation.swift`, `Views/DictationBar.swift`): the mic stands in every composer, also
  beside text already in the field, and always dictates; GPT Live is the `waveform` (in Jeff's own chat, where Senden
  stands while the field is empty). This replaces the earlier rule that the mic opens GPT Live.
  - A tap records at once. The composer's row becomes the recording in place, at the same height, so the chat never
    moves and the keyboard stays: × (verwirft) where the plus is, the level as thin bars, the time, ✓ where Senden is.
    ✓ turns it into "Schreibt …", then the words stand at the cursor, else at the end, with the right spaces.
  - Never sent by itself, least of all in Buzz and Mail.
  - What went wrong stands above the composer as a card (radius 32 = 20 + 12): "Nicht geschrieben (0:42)" with the reason,
    Verwerfen and Erneut versuchen; "Kein Zugriff auf das Mikrofon" with Einstellungen. The recording is deleted only once
    its text is in the field or Alex discards it.
  - During a call (GPT Live, the watch) the mic is dimmed like Senden without text.
  - The level is information, so it stays with Reduce Motion, but nothing runs: one line that fills.

- **Faces and logos (Alex, 10 Dec):** Jeff is always the 3D Jeff (`jeffAvatar.js`): live in the head and at his
  running turn, as a snapshot of the same figure (`JeffFace`, light and dark) in lists, chips, tabs and beside
  bubbles. T3 is T3's own logo, Buzz is the bee (`Logo-buzz`, with a dark variant). A Bereich shows the logo set
  in Jeff (`/api/areas/:id/logo`), its colour with the initial only without one. A Jeff session without a
  Bereich opens as Jeff's chat from every way in (one view, `JeffChatView`). `MEDIA:/path` lines show as the
  file (picture, video, file card via `/api/media`), never as text. `::artifact` is the native card (opens the link, long press: Öffnen, Link kopieren);
  `::preview` the widget in its own WKWebView (non-persistent, no navigation away), the same rules as on the web.

Deliberate departures from the rest of this file on the iPhone: the own bubble is Buzz blue (`#3451d1`), not
ink; primary buttons are white-on-black capsules; the source colour band on Eingang cards is gone (the logo stays).
Departures from Buzz: three symbols and Jeff's field instead of Buzz's search / Neu / agent bar, the rest in the
Seitenleiste; no emoji button in the composer; the mic dictates and the waveform opens GPT Live (Diktieren, above); "Link kopieren"
copies a `nostr:nevent` link (any Nostr client opens it) and "Thread folgen" is Jeff's own (new replies wait in
the Eingang), since neither is a Buzz relay feature; Jeff's transcripts have no day lines and no time
above Alex's bubble (the lines carry no timestamps); the thread hint has no reply faces (the API sends only a count);
Mail keeps its own search field and folder switch, since the bar search goes with the bar.

---

### iPad (Alex, 28 Dec 2026)

The same app with its own frame in a wide window (iPad, regular width, at least 700 pt); a narrower window shows the
iPhone's layout unchanged. Drafts: `jeff-ipad-vorlage/sessions-tabs-oben-*`. Views `ios/Jeff/Views/Pad*.swift`, rules
`Core/PadState.swift`; everything inside the frame (transcript, composer, cards, lists) is the iPhone's.

- **One bar on top** over the whole window, like the navbar on the desktop (Alex, 28 Dec, after build 99): the tabs Jeff,
  Sessions, Eingang (count), Kalender, Buzz, Mail in the window's middle, without a capsule: only the chosen one has a flat
  pill (`T.chip`; Alex, 29 Dec); on the same line at the right voice chat, Neue Session and Alex's face (Einstellungen),
  as quiet as the list's button on the left, the same in every tab. Never a
  navigation on the left. It is Jeff's own (`PadBar`), from system parts: the system's tab bar gives each column a second,
  mostly empty row for its buttons and lets a sidebar run up beside the tabs. In a narrow window the tabs stand closer,
  then smaller, then as symbols; the chosen one is semibold in a width it always has, and the count hangs at the
  upper right of "Eingang", past its last letter, without taking room: it covers no letter and nothing moves.
- **One head row per column** (`PadHeadRow`, 52 pt), all on one height right under the bar: the list's title and nothing
  else (in Sessions the Bereich as a menu: tile, name, ⌃⌄ on a round ground; a long name ends in "…"), the
  list 4 pt below the row (`PadLayout.headGap`), so the title has about as much air below as above; the page's title with Bereich, project and state, "…" at the
  right. Every title in a head row has one size and weight (`PadHead.font`, headline). No pill, no avatar, no row of
  tools. The Kalender has its view, days and actions in that row.
- **Fixed edges:** 16 pt (`T.pad`) on both sides of the window and of each column. In the list title, search, groups, rows
  and cards share the left and the right edge (only the chosen row's ground reaches 8 pt past it). On the page title,
  messages and composer share the reading column (`T.readWidth` 720 with 16 inside, centred); "…" ends under the face.
  `PadFrameTests` measures all of it, at most 1 pt off.
- **The list** is 360 pt wide in every tab, so nothing jumps between them. Folded it is gone in every tab. Its button always
  stands at the left end of the bar (16 pt, on the tabs' middle), folded or not; Jeff and Kalender have no list and no
  button. Why (Alex, 28 Dec, build 104): in the list's head it was wedged under the tabs, with the bar empty where it
  belongs, and it changed its place with every tap. The Bereich stays in the list's head: upright the bar has no room for it.
- **Jeff** (Alex, 29 Dec; before: Heute): the iPhone's start page in the reading column with its field at the foot and the ghost
  in the head row (`PadStart`). "Sessions" shows "Alle Sessions" by Bereich in the same tab (`PadAll`). What is sent opens in
  Sessions. The field keeps its own place; the list's Bereich does not move it. ⌘2 in a narrow window opens the Seitenleiste.
- **Sessions:** the list shows only the chosen Bereich, one folding group per project, last active on top; what waits,
  runs or is new always shows, of the rest six and "N weitere". A row: status mark, title on two lines, one quiet line
  (what it needs, else the time). The open one lies on `T.pick` (ink 10 %). Beside it the chat, or "Neue Session" with
  Jeff's still over the question (over the keyboard only the question). 
  A group's name opens the project's coordinator (without one its page, `BereichView(start:)`), its arrow (44 pt) folds;
  the Bereich menu lists the coordinators under their Bereich (Alex, 29 Dec).
- **Eingang:** compact rows left, the whole card right (Alex, 28 Dec: on build 100 the cards stood in the list and the
  page stayed empty). `Views/PadEingang.swift`, rules `Core/EinNav.swift`. A row, all of it tappable: logo, title on two
  lines, one quiet line, the time; long press gives the card's actions. The page shows the same `EinCard` in the reading
  column, long text and up to four earlier messages unfolded. Something is always chosen while something waits: the first
  on opening; after Erledigt, Später, Senden, Verwerfen the next, else the one before; Rückgängig chooses it again. New
  or re-sorted items never move the choice, and a further message of the same conversation keeps it. Antworten pushes the
  original over the card with a back button; it stays open, with the words not sent, when its item goes. "N weitere ohne
  Handlungsbedarf" opens Mail there. Empty: "Nichts wartet mehr auf dich." A notice chooses its item and opens the original.
- **Buzz, Mail:** the list left, the channel or mail right; nothing is chosen on opening, since opening marks as read.
- **Nothing from the server yet** (never an endless "Lädt …"): in the list's place a card says why, with "Einstellungen
  öffnen": not reachable (check Tailscale), not paired, or Tailscale with another account. At once when the server or the
  network answers so, else after 6 seconds.
- **What a link opens stands beside the chat** (Alex, 29 Dec): web pages, pictures and PDFs share one pane per tab with one
  head (`Views/PadDoc.swift`, `PadDocs` in `Core/PadState.swift`). The list folds away and comes back after it. On its side
  the chat is left (42 %), upright the pane is on top (56 %); a grip (17 pt to see, 44 to take) moves the border, neither
  part under 320 pt. In a narrow window the pane lies over everything, and × leads back to the chat, which was never left;
  only a new picture opens there as on the iPhone.
  - **Which links** (`Core/Links.swift`, the only place that decides): every http/https link of the app opens in Jeff, also
    from sheets (they close first). Meet, Zoom and Teams, `mailto:`, `tel:`, other apps and iOS settings go out. `javascript:`,
    `file:` and the like do nothing. In an HTML mail only a real tap opens something.
  - **Head:** back, forward, reload at the left, then the page's title over its domain, "…" (Link kopieren, Teilen, In Safari
    öffnen) and ×. A tap on the title makes it the address field. Under 520 pt forward and reload go into "…". A share token
    (`?sk=`) is never shown, read out or logged; copying and sharing keep it. A picture or PDF has Teilen and × there.
  - **Tabs** only from two on (44 pt, the front one on `T.chip` with its ×). Titles stand whole while the row has room; short of it the
    long ones give way, down to 232 pt a tab, then the row scrolls. The same link again selects its tab; a page's new
    window is a tab; one picture or PDF at a time is one too. × in the head and Esc close the whole pane, Esc first what
    is open in it (a question, the address field).
  - **States:** a 2 pt ink line while loading, over the ground, never over white; a page that fails is one calm notice in the pane's middle with
    "Erneut versuchen" and "In Safari öffnen"; an error page with words of its own stays, with that notice at its foot. What a page
    asks (alert, confirm, prompt) is a card over the page, not over the app: the chat stays usable. A download is a card at
    the foot: Öffnen, Teilen, Schließen.
  - **Down to the edge:** a page runs under the home indicator. A page exactly as tall as the window (an artifact) ends above
    it, so its own fixed bar stays free to tap; the strip below takes the colour of the page's last rows, never white under it.
  - **Picture and PDF:** two fingers or a double tap zoom; a picture has a 10 % black/white hairline. Every other file opens as
    on the iPhone.
  - What is shown lies in one room under the head (`stage`), so Pencil marks can lie over a page, a picture or a PDF alike.
- **A window that turns or changes its size** keeps the open session, the words not sent (also the start field's and those of "Neue Session", which go on in it), a running dictation, the page beside it with its place and the line
  Alex reads. One window only (store, chat, voice and dictation are app-wide). In a small window what stands in the top left
  corner moves clear of the system's three window buttons, at least 8 pt away (`windowButtons()`).
- **Keyboard:** ⌘N Neue Session, ⌘F search, ⌘1 to ⌘6 the tabs, ⌘↩ sends, Esc closes the pane. Holding ⌘ lists them.
- Not there yet: a project's own page and settings, Pencil marks, terminal, WhatsApp.

### MacBook-Bildschirm (iPhone and iPad, Alex, 31 Dec 2026)

The Mac's own screen, to see and to control, like Jump Desktop. `ios/Jeff/Remote/`. Entry: "MacBook" in the iPhone's
Seitenleiste, "MacBook-Bildschirm" in the Einstellungen (iPad: Alex's face). It covers the whole window.

- **Sign-in:** a plain form in the reading column: address, user, password, "Auf diesem iPhone merken" (off), one button at
  the foot. A failure stands on top of the form in words that say what to do, never a code.
- **The desk is black and always dark**, whatever the app's theme: next to the Mac's picture any other ground would be read
  as part of it. The bar stands beside the picture and never on it (the Mac's menu bar is there): on top, on an iPhone
  held sideways at the left edge. Trennen, Ganzer Bildschirm (only when zoomed), Tastatur, "…". Nothing else floats.
- **"…":** Bildschirm (Alle, Links, Rechts; only when two can be told apart; streamed: the Mac's own names, one at a time), Trackpad,
  "Schnellen Stream einrichten" or, once paired, the switch "Schneller Stream", Sparsam (Automatisch, An, Aus; not while streaming, it
  adapts by itself), Messwerte, Text einfügen, Mac entsperren (not while streaming), Bild neu laden, Gesten, Kopplung löschen. The gestures are explained there and not over the picture.
- **Messwerte** (off): one quiet line under the picture, never on it: "148 ms · 1,7 Mbit/s · 6,5 Bilder/s · 1512 × 982 von
  3024 × 1964 · Sparsam", once a second, digits of equal width. Where it is narrow the "von …" goes first. Until the first
  figures "Misst …". Numbers only, nothing of the screen, kept nowhere.
- **What the stream says** stands in one line between the bar and the picture, never on it: he confirms the pairing's digits on the Mac
  he sees below. "482 913 · Steht am MacBook derselbe Code?" Nein / Ja; where it is narrow the buttons go under the words. A change of
  the way is said there once ("Das MacBook ist gesperrt. Du siehst es über die Bildschirmfreigabe.") and goes when it is over.
  The picture changes over only when the new way has one in hand, never through black.
- **"Jeff Bildschirm" on the Mac** (`screen/`): the system's font and colours, no Dock icon. One window, 540 wide: three steps with a number that
  turns into a green check, each one sentence and buttons 44 high, since he may press them from the iPad over a slow picture; one
  filled button at a time. Then the devices with "Entfernen". While a device watches, a dark pill at the top of the screen says who, red
  dot, "Beenden"; it is not in the streamed picture. The menu bar symbol changes with it.
- **A smaller picture never moves anything:** size, zoom and pointer stay when the Mac sends fewer pixels. What is there stays, softer
  or sharper, until the new picture covers it; it never goes black in between. A big change over a slow way is seen growing.
- **Keys the touch keyboard lacks** (⌘ ⌥ ⌃ ⇧ Esc Tab, arrows, ⌦, ↩) are one row over the keyboard, 44 pt each. A modifier
  counts for the next key or click (filled), a second tap holds it (underlined).
- **Apple Pencil (iPad):** the tip is the left button exactly where it is, in both modes; the fingers go on moving, zooming and
  scrolling. Hovering moves the pointer, a double tap or squeeze is a right click (unless the Pencil's setting in iPadOS is off).
  While the tip is down and 0.4 s after, touches of the hand count for nothing. Under 3 pt a tap stays a click.
- **Gone is black:** in the app switcher and in the background the picture is covered at once, without a fade.
- **Motion:** keys and buttons give way to 0.96, the keyboard symbol changes in place, "Ganzer Bildschirm" grows out of its
  place; with Reduce Motion they only fade. The picture itself never animates.
- The iPhone turns sideways only here.
- **No counterpart on the web or in the Mac app:** the Mac app runs on the very Mac that is shown, and a browser cannot
  open the raw connection; it would need a relay through Jeff's server, which this must never go through.

## Apple Watch (`ios/JeffWatch`, Alex 22 Dec 2026)

Black, the dark values of `Theme.swift` (`ios/JeffWatch/Views/WatchTheme.swift`), German, big tap targets (44pt
capsules), calm and minimal. No mail, Buzz, calendar or history on the wrist. "Jeff fragen" is GPT Live, as on the
iPhone (Alex, 22 Dec: no text answers on the wrist).

- **Complication** (accessoryCircular for the Ultra's face, accessoryCorner): only Jeff, never a number. Nothing
  waits: his normal hat, resting. Something waits: the hat orange and lifted a little. Tinted and one-colour faces
  draw him desaturated (`widgetAccentedRenderingMode(.desaturated)`), so the lifted hat still tells. No animation
  there. A tap opens the list.
- **Braucht dich** (start): small Jeff (nods with the orange hat while something waits) and "N brauchen dich" /
  "1 braucht dich" / "Nichts offen", the waiting sessions as rounded rows (title at most two lines, status
  Freigabe / Frage / Braucht dich in orange), then the white "Jeff fragen". The iPhone's rule (HomeStatus "braucht
  dich" without Blockiert): never finished answers. iPhone out of reach: one short line and "Erneut versuchen", never
  the old list.
- **Entscheiden:** status, question, an approval's **whole** text in a card above the buttons (never cut), then
  Freigeben (white) / Ablehnen (red text), or the offered answers, and "Antworten" by the system's dictation. Without
  the full text from the server there is no Freigeben, only "Auf dem iPhone öffnen" (Handoff). Success ("Freigegeben",
  "Jeff macht weiter.") only after the server confirmed; an unclear outcome says so in orange and offers only "Neu laden".
- **Jeff fragen = a call** (GPT Live): tap, speak, Jeff answers aloud, on until Auflegen. No "Fertig" per sentence, no
  Vorlesen button. Big Jeff in the middle (84pt, 62 on 40/41 mm), one word for the state: Verbindet … / Hört zu / Jeff
  denkt nach (Jeff at work) / Jeff spricht / Fehler / Beendet. Behind Jeff and the buttons GPT Live's colourful glow
  rises from the bottom as on the iPhone (VoiceGlowKit, the same drive `Shared/Watch/GlowDrive.swift`): Hört zu
  follows Alex's voice, Jeff spricht Jeff's, Verbindet and denkt nach the gathered beam, Stumm a calm idle glow,
  Fehler red, Beendet off; at most 30 frames a second, calm with Reduce Motion and when the display dims. watchOS has
  no shaders, so there the package draws its layers with Canvas gradients: close to the iPhone, not pixel for pixel.
  Under the word at most one small line: the tail of what Jeff says (never instead of his voice), "Stumm" in orange,
  or "Antippen unterbricht Jeff" while he speaks. The call is half duplex (see ios/README.md): a tap on Jeff stops
  him. At the bottom two capsules side by side, icon only, always on screen without scrolling: Stumm (grey, white
  when on) and Auflegen (`#d93f3f`, the iPhone call's red). Fehler and Beendet: Jeff small, the message whole, one
  white button (Erneut versuchen / Neues Gespräch); closing is the back arrow. Never a silent fall back to text, never
  a silent call: Jeff's words arriving without his voice playing end the call with a clear message.

---

## Mac-Launcher (nativ, Swift, `mac/`)

Jeff's quick panel on the Mac is the native launcher (`mac/JeffLauncher`, PRODUCT.md "Mac-Launcher"); it replaced the
Electron Spotlight (⌥J, removed Dec 2026). SwiftUI with the Mac tokens of §4 (`mac/JeffLauncher/UI/Tokens.swift`,
colours resolved per appearance through the shared `Color.dyn` of `ios/Jeff/Design/Theme.swift`).

- **Panel:** non-activating `NSPanel` (the app in front stays in front and gets the paste) on every Space and over
  full-screen apps, centred in the upper third of the screen with the pointer; hides on a click elsewhere. The card
  is 680px (740 for the clipboard's list + preview), radius 12, 1px hairline ring, a soft two-layer shadow, pure
  `--raise` ground (no glass). One 14px inset; rows radius 6 inside the 6px list padding (concentric).
- **Calm:** one input line, no tabs, no dashboard. Without text: "Braucht dich" (at most 5, answerable in the row:
  choices, Erlauben/Ablehnen, ⌘R Antworten; "Braucht dich" rows 44px) and "Zuletzt" (at most 5). With text: the
  calculator's answer on top, then matches grouped (Apps, Fenster, Befehle, Sessions, Bereiche), groups in the order
  of their best match.
- **Rows:** mark centred in one 24px slot (app icon 20, Bereich swatch, Jeff's still 22, SF symbol; the input
  line's Jeff is 32 on the same axis) · title 13/500 + quiet sub · status in the fixed 92px column: one 16px icon
  slot, then the word 12/500 on one edge, blue and grey alike (`StatusCell`) · time 52px, tabular. Row content sits
  on the header's and footer's 14px edge on both sides; the selection (8% ink, 10% white in dark) is inset 6px.
- **Contrast ≥ 4.5:1** light and dark, also on the selection: quiet words `--sp-muted`, blue a step darker on the Mac
  (#2152e0 / #74adff), key hints in buttons muted; a secondary button has a 1px edge (#767676 / #8a8a8a).
  Measured by `Jeff Launcher --shots <dir>` (messung.md beside the screenshots).
- **Blue** only for what waits: the "Braucht dich" count, Freigabe/Frage, the reply mark. Apps, windows and
  commands show a quiet word ("Läuft", "Fenster", "Befehl"), never blue. The primary quick answer is ink-filled.
- **Jeff** is always the 3D figure with the white hat: the still (`JeffStill` asset = `web/src/ui/jeff-still-*.png`,
  light/dark) in the input line, his own sessions, the answer and the menu bar; never a drawing of its own.
- **Keys:** ↵ runs the row (opens a session or Bereich in the main window via `jeff://`), ⇥ asks Jeff (the answer
  streams in the panel; follow-ups ⇥ or ↵ in the same session; the hint "Jeff fragen ⇥" only when ⇥ really asks),
  ⌘J hands the session to the main window. Esc: clear the text, then back one screen, then close. Reopened within
  60 s the panel shows what it showed.
- **Footer:** at most three hints for keys that work right now (word + key cap), the action ↵ runs last and
  primary (ink word, ink-filled cap), a notice on the left ("Gesendet.", "Kopiert: …").
- **Usage strip** (`UI/UsageStrip.swift`, Alex, 23 Dec): between list and footer, only without text; it goes as soon as
  something is typed. Three equal columns (gap 20, inset 14): team-immo, team-make, Codex. Per account a 56px double ring
  around the 16px logo, stroke 4: outside the five hours, inside the week at 60 %; Codex has only the inner one. The ring
  fills with what is **used**. Beside it the name 13/600, then per window 11px tabular: word, percent, "↻ 11:20" (today
  and always for the five hours) or "↻ Fr". Green (#16a34a / #4cc38a) below 80 %, from 80 % orange, ring (#e07a10 /
  #f5a54a) and number (#a84a00 / #f5a54a). Not available: dashed grey ring, "nicht verfügbar"; with nothing available the
  logo at 45 %. The launcher asks for the numbers when it opens and every 5 minutes while it is open, never when closed (a
  question can cost a tiny model call, PRODUCT.md "Nutzung"); it shows what it has and new numbers fill in by themselves. A
  number counts for 30 minutes or until its reset, so an open strip does not jump. VoiceOver reads account, window, percent and reset. No animation, also not when numbers arrive.
- **Calculator:** the result as the top row, 24/600 tabular, what it came from quiet under it ("100 EUR · Kurs der
  EZB vom 19.12."); German numbers both ways (comma decimal, dot thousands). ↵ copies, ⌘↵ pastes.
- **Quick actions** (selected text): the selection as a quiet quote on top, the actions as rows ("mit Jeff" in the
  status column), typed text becomes an instruction of its own. The preview shows the action, the original quiet
  (struck through once the new text is done) and Jeff's text in ink as it streams; ↵ Annehmen (replaces the
  selection), Esc Verwerfen, typing asks for a change.
- **Colour:** a 64px swatch with the hex, then Hex / RGB / HSL as rows with the colour's dot.
- **Clipboard:** a magnifier in the input line; titles run to the time column (system ellipsis …), no pin glyph
  (the section says it); pictures as a real 24px thumbnail (ImageIO, cached) and "Bild 640 × 400". **Preview:** the
  meta line right under the content, no dead space; pictures with a 10% black/white outline, files with their icons
  and folder, colours as a swatch with hex and rgb; a meta line ("Aus Mail · 15:50 · 106 Zeichen", tabular).
- **Motion:** the answer's question and turn rise 4px and fade in, 60ms apart; buttons scale to 0.96 on press;
  nothing else moves.
- iPhone: no launcher; its counterpart is a widget / Control (separate).

## Appendix: the legacy theme layer (flag off)

With `features.redesign` off the app is the predecessor's layout with an optional legacy theme layer.
That layer stays until the redesign is the default, and gets no new design work. It still draws the old
blue focus ring; it follows this file when the redesign becomes the default. `config/custom.css` is
served at `/api/theme/custom.css` and loaded last.
- macOS shell: native vibrancy from Electron; `html, body, #root` stay transparent; never add CSS blur
  on top of the OS blur.
