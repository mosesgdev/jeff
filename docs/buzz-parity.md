# Buzz-Parität: Funktionsinventar

Diese Datei listet jede für Nutzer sichtbare Funktion aus Buzz Desktop 1.0.22 (Hilfe `docs/buzz-help.md`, Kapitel
„Where things are“, „Conversations“ und „Saved“) und hält fest, was Jeffs Buzz-Ansicht heute davon kann. Ziel ist
Frontend-Parität der Buzz-Ansicht mit Buzz Desktop; Quellenangaben beziehen sich auf den Buzz-Quelltext (`src/…`,
Apache 2.0, nur gelesen). Phase 1 ist Aussehen und Seitenleiste, Phase 2 Nachrichten und Threads, Phase 3 Composer,
Suche, Aktivität, Kanäle und Canvas. Der Status wird nach jeder Phase nachgeführt; erlaubt sind nur „offen“,
„fertig“, „Relay kann es nicht“ und „bewusst nicht“.

Jeff heute: `web/src/ui/comms/Buzz.tsx`, `BuzzJeff.tsx`, `BuzzMd.tsx`, `web/src/lib/buzz.ts`, `server/buzz/*.ts`.

## Phase 1: Aussehen und Seitenleiste

| Funktion | Buzz-Verhalten | Quelle | Jeff heute | Phase | Status |
|---|---|---|---|---|---|
| Seitenleiste als Kartenstapel | Karten Favorites, Workspaces, Team, Direct messages mit „Neu“-Knöpfen. | src/features/channel-navigation/SidebarCard.tsx, SidebarRowsCard.tsx | Karten Favoriten, Gruppen, Kanäle, Direktnachrichten auf grauem Grund, Ordnung aus Buzz (kind 30078). | 1 | fertig |
| Karte per Drag verschieben | Eine Karte lässt sich an eine andere Stelle ziehen. | src/features/channel-navigation/ChannelSidebarDnd.tsx | Karte am Kopf ziehen, Reihenfolge geht als `sectionOrder` nach Buzz. | 1 | fertig |
| Karte per Menü hoch/runter | „Move up“ / „Move down“ im Kartenmenü. | src/features/channel-navigation/SidebarCard.tsx, WorkspaceComposition.tsx | „Nach oben“ / „Nach unten“ im Kartenmenü (⋯ und Rechtsklick). | 1 | fertig |
| Kartenhöhe ziehen | Unterkante ziehen legt fest, wie viele Zeilen eine Karte zeigt. | src/bundled/channels/SidebarCardResize.tsx | Mehr/weniger Zeilen über den Knopf am Kartenfuß statt Ziehen; nur lokal gespeichert wie in Buzz. | 1 | fertig |
| „See all“ mit Zurück/Escape | Volle Liste einer Karte in der Leiste, Back oder Esc kehrt zurück. | src/features/channel-navigation/SidebarListPage.tsx | „Alle anzeigen N“ öffnet die volle Liste, Zurück oder Esc kehrt zurück. | 1 | fertig |
| Offenes Gespräch bleibt sichtbar | Liegt das offene Gespräch hinter der Kartenkante, zeigt die Karte es als eine Zeile mehr unter der letzten. | src/bundled/channels/SidebarCardResize.tsx (clip) | Genauso: die offene Zeile hängt markiert unter den gezeigten, „Alle anzeigen“ bleibt. | 1 | fertig |
| „N more unread“ an der Kartenkante | Liegt Ungelesenes, das auf einen wartet (DM, Erwähnung, gefolgter Thread, nicht stumm), hinter der Kante, ersetzt „N weitere ungelesen“ mit Punkt das „See all“; Klick öffnet die Karte bis zum untersten. | src/bundled/channels/SidebarCardResize.tsx (waitingPastEdge), conversation-rows.ts | Genauso; „wartet“ kommt vom Server (ungelesen und DM, Erwähnung oder Thread aus dem Eingang). | 1 | fertig |
| Alte Solo-Workspaces übernehmen | Der alte Solo-Eintrag (buzz-me-kit-v1:…:groups:me) wird gelesen, geprüft und mit den Team-Gruppen zusammengeführt; erst danach ist die Leiste beschreibbar. | src/features/relay/session.ts readLegacyWorkspaces, workspace-migration.ts, channel-templates/capability.ts readLegacyGroups | Genauso (server/buzz/sidebar/legacy-solo.ts); den Solo-Eintrag ändert Jeff nie. Nicht lesbar oder nicht zusammenführbar: nur lesen, mit Hinweis. Live lesend geprüft (22.12.): beschreibbar. | 1 | fertig |
| Workspace anlegen | Neuer Workspace als eigene Karte für Kanäle, Chats und DMs. | src/bundled/channels/WorkspaceNewMenu.tsx, SoloWorkspaces.tsx, src/features/relay/sidebar-preferences.ts | „Neue Gruppe“ am Leistenende, im Karten- und Zeilenmenü; schreibt Buzz' Format. Live lesend geprüft (22.12.): Alex' Leiste ist beschreibbar; den ersten echten Schreibvorgang löst Alex aus. | 1 | fertig |
| Workspace umbenennen | Name im Workspace-Menü ändern. | src/bundled/channels/WorkspaceRow.tsx, SidebarSection.tsx | Kartenmenü „Umbenennen“. Live lesend geprüft (22.12.): Alex' Leiste ist beschreibbar; den ersten echten Schreibvorgang löst Alex aus. | 1 | fertig |
| Workspace-Icon | Emoji oder Icon für die Workspace-Überschrift. | src/bundled/channels/SidebarSectionEmojiInput.tsx, SidebarGroupIcon.tsx | Kartenmenü „Icon“ (Emoji) und „Icon entfernen“. Live lesend geprüft (22.12.): Alex' Leiste ist beschreibbar; den ersten echten Schreibvorgang löst Alex aus. | 1 | fertig |
| Workspace löschen | Workspace entfernen, Gespräche fallen zurück. | src/features/channel-navigation/WorkspaceComposition.tsx, src/bundled/channels/SidebarSection.tsx | Kartenmenü „Gruppe löschen“ mit Bestätigung, Gespräche fallen zurück. Live lesend geprüft (22.12.): Alex' Leiste ist beschreibbar; den ersten echten Schreibvorgang löst Alex aus. | 1 | fertig |
| Gespräch in Workspace ziehen | Kanal oder DM per Drag in einen Workspace legen. | src/features/channel-navigation/ChannelSidebarDnd.tsx, SpringLoadedNavigationItem.tsx | Zeile auf eine Karte ziehen. Live lesend geprüft (22.12.): Alex' Leiste ist beschreibbar; den ersten echten Schreibvorgang löst Alex aus. | 1 | fertig |
| „Move to“ / „Remove from“ | Untermenü listet Favorites und Workspaces, aktueller Ort markiert. | src/bundled/channels/MoveToSubmenu.tsx | Zeilenmenü „Verschieben nach“ (aktueller Ort markiert), „Aus X entfernen“. Live lesend geprüft (22.12.): Alex' Leiste ist beschreibbar; den ersten echten Schreibvorgang löst Alex aus. | 1 | fertig |
| Workspace-Vorgaben für neue Chats | Ordner und Standard-Agenten für neue Chats im Workspace. | src/features/channel-navigation/solo-workspaces.ts | Nicht vorhanden. Grund: Agenten und lokale Ordner des Buzz-Hosts. | — | bewusst nicht |
| Agenten verwalten Workspaces | Eigene Agenten legen an, benennen um, sortieren die Leiste. | src/features/channel-navigation/solo-workspaces.ts | Nicht vorhanden. Grund: Agenten-Ausführung. | — | bewusst nicht |
| Abschnitt einklappen | Workspace- oder Kartenüberschrift klappt die Liste zu. | src/bundled/channels/SidebarSection.tsx, src/features/channel-navigation/SoloDisclosure.tsx | Kartenkopf klappt zu, nur lokal wie in Buzz. | 1 | fertig |
| Favoriten / Sterne | Stern legt ein Gespräch in Favorites, synchron über Geräte (kind 30078). | src/bundled/channels/SidebarStarIcon.tsx, src/features/relay/sidebar-preferences.ts | Sterne synchron mit Buzz (channel-stars); alte lokale „Anheften“ werden erst bei Alex' erster Änderung übernommen. | 1 | fertig |
| Stummschalten | „Mute“ dämpft alles außer Erwähnungen. | src/bundled/channels/useOptimisticMute.ts, src/bundled/inbox/useActivityMutes.ts | Zeilenmenü „Stummschalten“, synchron (channel-mutes); stumme Zeilen gedämpft. | 1 | fertig |
| Sortierung je Abschnitt | Alphabetisch oder nach letzter Aktivität, pro Karte wählbar. | src/bundled/channels/SidebarSortModifiers.ts, src/features/relay/sidebar-sort.ts | Kartenmenü Zuletzt aktiv / A–Z, synchron (channel-workspace-sort). | 1 | fertig |
| Filter je Abschnitt | Nur ungelesene oder aktive Gespräche einer Karte zeigen. | src/bundled/channels/useSidebarFilters.ts, SidebarActiveDialog.tsx | Kartenmenü Alle / Ungelesen / Aktiv in 7, 30, 90 Tagen, synchron (channel-workspace-filter). | 1 | fertig |
| Ungelesene zuerst | Ungelesene Gespräche stehen oben. | src/bundled/channels/SidebarUnreadsFirst.ts, SidebarViewMenus.tsx | An je Karte, abschaltbar im Kartenmenü, nur lokal wie in Buzz. | 1 | fertig |
| Ungelesen-Zähler in der Zeile | Zeile hervorgehoben mit Zähler aus dem Lesestand. | src/bundled/channels/SidebarUnread.tsx, UnreadBadge.tsx | Zähler und Hervorhebung aus Buzz-Lesestand. | 1 | fertig |
| Zeilen-Kontextmenü | Hover-Aktionen, ⋯ und Rechtsklick auf Gesprächszeilen. | src/bundled/channels/useChannelRowMenu.ts, ChannelSidebarMenuItem.tsx | Rechtsklick und ⋯ auf jeder Zeile. | 1 | fertig |
| Tastatur in der Seitenleiste | Tab erreicht Abschnittsaktionen, Fokus bleibt nach Änderungen erhalten. | src/features/channel-navigation/sidebar-focus-recovery.ts | Tab über Zeilen und Kartenköpfe, Shift+F10 / Menütaste öffnet das Menü, Pfeile und Enter darin. | 1 | fertig |
| Plugins-Karte | Angeheftete Plugin-Seiten, „All plugins“. | src/features/channel-navigation/SidebarSectionSources.tsx | Nicht vorhanden. Grund: Plugins und Marketplace. | — | bewusst nicht |
| Solo-Karte | Solo-Chats mit lokalen Agenten. | src/bundled/channels/SoloInventory.tsx, SoloRegions.tsx | Nicht vorhanden. Grund: Solo-Chats mit lokalen Agenten. | — | bewusst nicht |
| Top-Leiste: Communities und Profil | Community-Picker und Profilbild öffnet Settings. | src/features/communities/CommunityPickerItem.tsx | Alle Communities stehen gleichzeitig in der Liste. Grund: Community- und Identitätsverwaltung. | — | bewusst nicht |
| Threads als Sheet oder Seitenbereich | Thread öffnet als Sheet über dem Composer oder als Tab rechts. | src/bundled/channels/InlineThreadSheet.tsx, PageTabs.tsx, TabHosts.tsx | Thread als Blatt über dem Eingabefeld; Knopf „In die Seitenspalte“ und zurück, Wahl wird gemerkt. | 1 | fertig |
| Tabs nach Neustart wiederherstellen | Offene Thread-Tabs kehren in gleicher Reihenfolge zurück. | src/bundled/channels/useConversationTabs.tsx, useChannelTabState.ts | Nur der zuletzt offene Kanal wird gemerkt, nicht der Thread. | 2 | offen |
| Kanalname im Thread führt zum Kanal | Name oben im Thread springt zur ersten Nachricht im Kanal. | src/bundled/channels/ConversationTab.tsx | Thread-Kopf zeigt „in #kanal“ ohne Sprung. | 2 | offen |
| Profilbildgröße | Settings: Small, Medium, Large. | src/app/AppearanceSettings.tsx | Feste Größe nach Jeffs Design. Grund: Jeff folgt DESIGN.md, keine Buzz-Einstellungen. | — | bewusst nicht |
| Profil-Hover und Profil öffnen | Hover zeigt Status und Ortszeit, Klick öffnet Profil, „Copy npub“. | src/features/profiles/ProfilePeek.tsx, ProfileLocalTime.tsx, src/features/identity/PublicKeyPanel.tsx | Nur Name und Bild, kein Profil. | 2 | offen |
| Zeitzone im Profil | Zeitzone setzen und bei Abweichung nachführen. | src/features/profiles/ProfileHeaderTime.tsx | Nicht vorhanden. Grund: Identitätsverwaltung. | — | bewusst nicht |
| Verlaufs-Kürzel ⌘←/⌘→, ⌘[/⌘] | Zurück und vor in der Navigation. | src/features/shortcuts | Navigation gehört Jeffs Rahmen (Rail). Grund: Jeffs eigene Navigation. | — | bewusst nicht |
| Buzz neu laden ⌘R | Neu laden, Agenten laufen weiter. | src/app/App.tsx | Jeff lädt sich bei neuem Build selbst neu. Grund: betrifft Buzz' lokalen Host und Agenten. | — | bewusst nicht |
| Settings-Gruppen | Community, Admin, Buzz, Plugins. | src/app/Settings.tsx | Nicht vorhanden. Grund: Einstellungen des Buzz-Desktop-Hosts. | — | bewusst nicht |

## Darstellung: am Buzz-Code nachgemessen

„Funktion vorhanden“ reicht nicht für „fertig“: hier steht je Teil das Maß aus dem Buzz-Code (Standarddichte, Avatar
„small“, Textgröße 1), das Maß in Jeff und ob eine Abweichung behoben oder bewusst ist. Bewusst sind nur Jeffs Farben
und deutsche Texte. Quellen: M = `src/features/messages/Messages.module.css`, C = `src/shared/design-system/styles/components.css`,
T = `…/styles/tokens.css`, MR = `src/features/messages/MessageRow.tsx`. Geprüft headless mit erfundenen Daten
(`web/test/buzz-compare.ts` misst und legt Jeff neben einen Screenshot des Originals).

| Teil | Maß im Buzz-Code | Maß in Jeff | Abweichung |
|---|---|---|---|
| Seitenleiste: Karte | Radius 16, Innenabstand 4/8, 4px zwischen Karten (`bundled/channels/Channels.module.css:312`, `SidebarFrame.module.css:280`) | Radius 16, 4/8, 4px | behoben |
| Seitenleiste: Zeile | 28px hoch, Radius 16, 4px/16px, Abstand 6, 14px, 2px zwischen Zeilen, ungelesen 700 (C:2931, C:3214, `ChannelSidebarRow.module.css:1, 372`) | 28px, Radius 16, 4/8/4/16 (rechts Platz für ⋯), 14px, 2px, 700 | behoben; gefüllte aktive Zeile in Jeffs `--prim` bewusst (Farbe) |
| Seitenleiste: Zähler | Caption 12/16, 1lh hoch, 0/4px, Pille, leiser Grund (C:3164) | 12/16, 16px, 0/4px, Pille, 8 % Tinte | behoben |
| Seitenleiste: Kartenkopf | min. 32px (`--size-row`), 0/16px (C:2164) | 32px | behoben |
| Kanalkopf | min. 40px, 1px Linie unten, Titel 14px (C:2029, `ChannelHeaderIdentity.tsx:108`) | 40px, 1px, 14/500 | behoben (vorher 52px, 15px) |
| Tageslinie | 12/16, Linien 0,5px, 20px oben und unten, Abstand 16 (M:200) | 12/16, 0,5px, 20px, 16 | behoben |
| Kopfzeile der Nachricht | `.message .byline` → Caption: Name 12/16 500, Zeit 12/16 leise, Abstand 8 (M:353, M:4114) | Name 12/16 500, Zeit 12/16, 8 | behoben (vorher 14px) |
| Status-Emoji | kind 30315 d=general, Emoji 14px neben dem Namen, 💬 bei nur Text, Tooltip (`relay/user-status.ts`, `StatusDisplay.tsx`) | gleich | Abweichung offen: Jeff liest den Status beim Laden, nicht live |
| Avatar | 32px, oben bündig mit der ERSTEN Blase (`--avatar-inset` 4px), 8px daneben, Agenten abgerundet eckig (M:255, M:3732, M:3822–3893) | 32px, Oberkante = Blasenoberkante (gemessen 0px), 8px | behoben (vorher unten an der letzten Blase) |
| Blase | 12px/16px, Radius 16, 14/20, Breite nach Inhalt bis max(60 %, 100 % − 104px) (M:3707, M:328) | gleich | behoben (vorher 9/16, Radius 20, 14/21) |
| Eigene Nachricht | rechts, Spiegelung, Grund `--bubble-neutral` #e9e9ea / dunkel #2e2e2e (M:347, M:3995, T:796) | rechts, `--blk` #ececec / dunkel 7 % Tinte | Farbe bewusst (Jeff-Token) |
| Folgenachricht | 2px oben/unten, ohne Avatar und Zeit (M:293, MR:2032) | 2px, ohne Avatar, Zeit als Tooltip | Abweichung offen (Phase 2): Buzz zeigt die Zeit in der Aktionsleiste bei Tastaturfokus |
| Reaktionen | in der Blase, 8px darüber, 8px nach links; eine Person: runder 26px-Knopf, ab zwei Kapsel mit Zahl (Polster 5/7); Emoji 12px mit 2px Rand, auf 14px gemalt (scale 7/6); Hinzufügen-Knopf mit derselben Füllung 6 %, Symbol 65 %; untere Ecken 24 (M:449–620, M:714, `MessageReactions.tsx:400`, components.css:617) | gleich, gemessen 26×26 rund, Emoji-Kasten 22px skaliert | behoben (22.12.: Chip rund, Emoji 14px, grauer Hinzufügen-Knopf) |
| Antwortzeile | Ghost-Knopf 12/16 400 in `--text-standard` (fast schwarz), ohne Pille; Gesichter in 24px-Plätzen mit 1,5px Innenrand (Bild 21px), 4px überlappend, höchstens 4 (3 + „+N“); Linie = obere Hälfte des Knopfs (beginnt 4px unter Blase oder Karte), 2px, Radius 20; 8px-Punkt bei neu (`ReplySummary.tsx`, `AvatarStack.module.css:36`, M:1319–1418) | gleich | behoben (22.12.: Text schwarz, Bild 21px, Linie berührt nichts) |
| Erwähnung | Chip: 2px um das Bild (konzentrisch), 6px nach dem Namen, Füllung 10 % Schwarz (dunkel 16 % Weiß), 500, Bild 1lh; Person Pille, Agent 0,4em rund mit Squircle-Bild; ohne „@“ (`InlineReference.module.css:37–120`, `chips.css:34–48, 155–190`, M:3943) | gleich; nur p-getaggte Personen, die der Text mit „@Name“ nennt | Farbe für „an Alex“ in Jeffs Blau bewusst |
| Link | Symbol 1em je Dienst (Tabler-Umrisse, Strich 2; Globus sonst), rohe Adresse über 45 Zeichen: 34 + „…“ + 10 (`bundled/links/InlineLink.tsx:50, 110, 150, 276`, `icons/index.ts`) | gleich, dieselben Tabler-Formen (MIT); volle Adresse im Tooltip und beim Kopieren | Linkfarbe Tinte statt Buzz-Akzent bewusst (Farbe) |
| Linkkarte | nur einfache Webseiten; 8px unter der Blase, 16px zum Folgenden (`LinkPreviews.module.css:79`); (kein bekannter Dienst, keine Datei), höchstens 5, 8px, 1px Rand, Radius 16, Kachel 40/8, Titel 14/500, Seite 12 (`link-previews/safety.ts:65`, `LinkPreviews.tsx:32`, `SmallCard.module.css`) | gleich; Abruf auf Jeffs Server (5 s, 512 KB, keine internen Adressen) | behoben (22.12.: Abstand zur Antwortlinie) |
| Hover-Leiste | an der oberen rechten Ecke der Blase, Radius 20, 2px innen, 32px Knöpfe; direkt: Reaktion, Antworten, Link kopieren, Mehr (M:2501–2547, `MessageActionBar.tsx:657`) | gleich, gemessen 8px vom Blasenrand, unten bündig mit der Blasenoberkante | „Jeff fragen“ als Jeff-eigener Knopf |
| Bild, Datei | Bild 360px breit, Radius 16; Datei 288px, min. 54px, Radius 18 (M:742, M:1697) | gleich | behoben (22.12.: Medien als Gruppe, Dateien als Karten unter der Blase) |
| Eingabefeld | Radius 25, 1px Rand, `shadow-xs`, 12/6/6 innen, Text über Werkzeugleiste, 14px, 16px unten (M:990, M:1148) | Radius 25, 1px Rand, `shadow-xs`, 14px, 16px unten, einzeilig | Abweichung offen (Phase 3): Aufbau mit Werkzeugleiste |
| Thread-Blatt | um das Eingabefeld 8px herum, Radius 25 + 8 = 33, Kopf 64px, oben mind. 8rem frei (`ComposerSheet.module.css:36–69`) | gleich | behoben (vorher Radius 28, 74 % hoch) |

## Phase 2: Nachrichten und Threads

| Funktion | Buzz-Verhalten | Quelle | Jeff heute | Phase | Status |
|---|---|---|---|---|---|
| Verlauf nach oben nachladen | Ältere Nachrichten laden seitenweise beim Hochscrollen (Fenster bis 200 je Seite). | src/features/relay/window.ts, history-seek.ts, src/features/messages/history-prefetch.ts | Beim Hochscrollen (oberste 400px) die nächste Seite zu 80: erst was der Server hält (`?limit`), dann `/more` beim Relay; die Stelle auf dem Schirm bleibt stehen, oben „Anfang von #…“. | 2 | fertig |
| „Neu“-Trenner | Linie vor der ersten ungelesenen Nachricht. | src/features/messages/ChannelTimeline.tsx, ThreadPanel.tsx | „Neu“ in Jeff-Blau mit 1px-Linien (12px, Abstand 12, 8px oben/unten) vor der ersten ungelesenen fremden Nachricht beim Öffnen; bleibt für den Besuch stehen. Im Thread noch nicht. | 2 | fertig |
| Zum Neuesten springen | Knopf springt ans Ende und folgt neuen Nachrichten. | src/features/messages/JumpToLatestButton.tsx | Kapsel (Glas, 28px, Pfeil 16) unten in der Liste, sobald 400px vom Ende: „Zum Neuesten“ oder „N neue Nachrichten“; Klick scrollt weich ans Ende (ohne Bewegung bei reduzierter Bewegung) und folgt wieder. | 2 | fertig |
| Tagestrenner und Gruppierung | Nachrichten nach Tag, Folgenachrichten kompakt. | src/features/messages/message-grouping.ts | Tagesgruppen und kompakte Folgezeilen. | 2 | fertig |
| Schnellreaktion | Häufige Emojis in der Hover-Leiste, erneut tippen nimmt zurück. | src/features/messages/quick-reactions.ts, MessageActionBar.tsx | Vier feste Emojis, Umschalten per kind 7 / kind 5. | 2 | fertig |
| Reaktionen anzeigen | Chips mit Anzahl, Tooltip nennt Personen. | src/features/messages/MessageReactions.tsx | Chips mit Anzahl und Namen im Tooltip. | 2 | fertig |
| Voller Emoji-Picker mit Suche | Picker mit Suche, Kategorien, zuletzt benutzt. | src/bundled/emoji/EmojiPicker.tsx, ReactionPicker.tsx, emoji-search.ts | Nur die vier Schnellemojis. | 2 | offen |
| Eigene Emoji der Community | Sets kind 30030 mit `d`=`buzz:custom-emoji`, Tags `["emoji", code, url]`, Reaktion `:code:` mit emoji-Tag. | src/features/relay/emoji.ts, emoji-directory.ts, src/bundled/emoji/CustomEmoji.tsx | `:code:` erscheint als Text, kein Bild. | 2 | offen |
| Im Thread antworten | „Reply“ öffnet den Thread mit Antwortfeld. | src/features/messages/ThreadPanel.tsx, ReplySummary.tsx | Thread rechts, NIP-10 root/reply-Tags. | 2 | fertig |
| Antworten-Zähler unter Nachricht | „N Antworten“ öffnet den Thread. | src/features/messages/ReplySummary.tsx | Zähler mit Zeit, live nachgeführt. | 2 | fertig |
| Auch in den Kanal senden | Thread-Antwort zusätzlich im Kanal zeigen (Tag `broadcast`). | src/features/messages/MessageComposer.tsx, src/features/relay/messages.ts | Nicht vorhanden. | 2 | offen |
| Link kopieren | Kopiert `https://<community>/open/…`, öffnet in Buzz. | src/features/messages/message-copy.ts | Kopiert Buzz' eigenen Link `https://<Relay-Host>/open/message?channel=…&id=…[&thread=…]`, öffnet in Buzz. | 2 | fertig |
| Text kopieren | Auswahl oder Nachricht kopieren. | src/features/messages/selection-copy.ts | „Text kopieren“ im Menü. | 2 | fertig |
| Weiterleiten | Nachricht in ein anderes Gespräch weiterleiten, mit Notiz. | src/features/messages/ForwardMessage.tsx, src/features/relay/forwarded-message.ts | Dialog wie Buzz: ein Ziel (Kanal oder DM), Notiz, Vorschau der Kopie, wer sie lesen kann, „Weiterleiten an …“. Sendet kind 9 mit Notiz, Zitat und `buzz:forward`-Snapshot; eine Weiterleitung reicht das Original weiter. Angekommene Weiterleitungen als Karte („Weitergeleitet“, Autor, Ort, „Original öffnen“). Anhänge auf Buzz' Speicher lehnt Jeff mit Buzz' Satz ab (Buzz lädt sie neu hoch). Nur gegen Fake-Relay geprüft. Mehrere Personen als neue DM fehlt. | 2 | fertig |
| Chat zu einer Nachricht starten | Neuer Chat mit einem Agenten über die Nachricht. | src/bundled/channels/StartLinkedChat.tsx | Stattdessen Jeff-Session aus dem Thread. Grund: Solo-Chats mit lokalen Agenten. | — | bewusst nicht |
| Agenten-Aktivität ansehen | „View activity“ zeigt, was ein Agent getan hat. | src/features/messages/MessageRow.tsx, src/bundled/agent-activity | Nicht vorhanden. Grund: Agenten-Ausführung. | — | bewusst nicht |
| Bearbeiten | Eigene Nachricht formatiert bearbeiten (kind 40003). | src/features/messages/useMessageEdit.ts, MessageManagement.tsx | Eigene Nachrichten als Klartext bearbeiten, kind 40003, „(bearbeitet)“. | 2 | fertig |
| Löschen | Eigene Nachricht löschen mit Bestätigung. | src/features/messages/MessageManagement.tsx | „Löschen“ mit „Wirklich löschen“, kind 5. | 2 | fertig |
| Als ungelesen markieren | Nachricht oder Gespräch zurück auf ungelesen. | src/bundled/channels/ChannelReadMenuItem.tsx, src/bundled/inbox/InboxPage.tsx | Im ⋯-Menü fremder Nachrichten: Kanal (bei Antworten: Thread) zählt ab der Nachricht als ungelesen, bis Alex ihn wieder liest; Jeff liest ihn nicht sofort wieder als gelesen. Wie Buzz nur auf dem Gerät (Jeff), nicht im Read-State; Buzz' synchrone Kanal-Marke (read-state-unread-v2) fehlt. | 2 | fertig |
| An Kanal anheften | „Pin to channel“ sendet kind 40010 (lösen 40011) mit Tags `h` und `e`, bis 250 Pins. | src/features/relay/pins.ts, messages.ts | „An den Kanal anheften“ / „Vom Kanal lösen“ (in DMs „Unterhaltung“) im ⋯-Menü, kind 40010/40011 mit h und e als Alex. Nur gegen Fake-Relay geprüft. | 2 | fertig |
| Liste angehefteter Nachrichten | Tab „Pinned“ liest die Relay-signierte Liste kind 30623 (`d`=Kanal). | src/bundled/channels/pins-panel.tsx, src/features/relay/pins.ts | Pin-Knopf im Kopf (nur wenn etwas angeheftet ist, ohne Zahl) öffnet die Liste als Popover: neueste zuerst, „Zur Nachricht“, „Lösen“; nur die vom Relay (NIP-11 `self`) signierte Liste kind 30623, live nachgeführt. | 2 | fertig |
| Pin im Kopf und an der Nachricht | Pin im Kanalkopf und neben der Uhrzeit öffnet den Tab. | src/features/messages/MessageRow.tsx, src/bundled/channels/ChannelHeaderMenu.tsx | 12px-Pin nach der Uhrzeit (in Folgeblasen am Textende), öffnet die Liste. | 2 | fertig |
| Pin-Unterstützung erkennen | Keine NIP-11-Meldung: Relay lehnt mit „unknown event kind“ ab, Buzz sagt „does not take pins“. | src/features/relay/pins.ts, src/features/messages/RefusedPin.tsx | Pins nur, wenn NIP-11 `nip-cl` und `self` meldet; lehnt das Relay mit „unknown event kind“ ab, verschwinden Menüpunkt und Knopf mit Buzz' Satz. | 2 | fertig |
| Linkvorschau | Karte je Webseite, bis fünf je Nachricht, `<…>` unterdrückt sie. | src/bundled/link-previews/LinkPreview.tsx, loader.ts, src/features/messages/LinkPreviews.tsx | Karten nach Buzz' Regel, Seiten auf Jeffs Server gelesen (5 s, 512 KB, keine internen Adressen). | 2 | fertig |
| Linkvorschau für alle entfernen (×) | Plugin setzt den Link in `<…>`. | src/bundled/link-previews/index.tsx | Nicht vorhanden. Grund: Linkvorschau-Plugin. | — | bewusst nicht |
| Medienreihe | Bilder und Videos zuerst, ein bis zwei Reihen fester Höhe, „+N“. | src/features/messages/PhotoMasonry.tsx, MessageAttachments.tsx, masonry.ts | Bilder und Videos verlassen den Text: eins bis 360×320, mehrere als Buzz-Masonry (eine oder zwei Reihen, höchstens 16, „+N“). | 2 | fertig |
| Datei- und Kartenreihe | Dateien, Sprachnachrichten, Linkkarten in einer Reihe fester Größe. | src/features/messages/MessageAttachments.tsx, FileAttachment.tsx, card-sizes.ts | Dateien und Sprachnachrichten als 58px-Karten unter der Blase, Linkkarten danach. | 2 | fertig |
| Bildbetrachter (Lightbox) | Vollbild mit Blättern durch die Bilder einer Nachricht. | src/features/messages/ImageViewer.tsx, MediaReviewViewer.tsx | Vollbild mit Blättern (←/→, „i / n“), Herunterladen, Esc. | 2 | fertig |
| Medien ausblenden | „Hide“ klappt die Mediengruppe zu, Label zeigt sie wieder. | src/features/messages/CollapsibleMediaGroup.tsx, collapsed-media.ts | „N Bilder ausblenden“ beim Überfahren, zugeklappt nur das Label; pro Nachricht gemerkt (500). | 2 | fertig |
| Video-Geschwindigkeit | Menü mit Geschwindigkeiten, Alt-Klick schaltet 2x. | src/features/messages/VideoPlayer.tsx | Native Player-Steuerung mit Geschwindigkeitsmenü. | 2 | fertig |
| Alle Bilder herunterladen | „Download all images“ im ⋯-Menü. | src/features/messages/MediaDownloadAction.tsx | „Alle Bilder herunterladen“ im ⋯-Menü ab zwei Bildern. | 2 | fertig |
| Datei herunterladen | Dateikarte lädt herunter oder öffnet. | src/features/messages/FileAttachment.tsx, native-download.ts | PDF öffnet, andere Dateien laden über Jeffs Server herunter. | 2 | fertig |
| „Show in Finder“ / erneut laden | Gespeicherte Kopie im Finder zeigen. | src/features/messages/use-native-download.ts | Nicht vorhanden. Grund: betrifft Buzz' lokalen Host, Finder. | — | bewusst nicht |
| Lange Agenten-Nachricht einklappen | Zusammenfassung mit „Show more“/„Show less“, eigene neueste offen. | src/features/messages/DetailsMessage.tsx, CollapsibleMessage.tsx, details-preference.ts | Volle Länge immer sichtbar. | 2 | offen |
| Agenten- und Diff-Nachrichten | Kanal zeigt auch kind 40002 (Agenten-Umschlag) und 40008 (Diff). | src/features/relay/channel-kinds.ts, contracts.ts | Server liest nur kind 9. | 2 | offen |
| Minimierte Nachrichten | Thread-Titel, Relays und Karten als Randmarke oder kompakte Zeile. | src/features/messages/minimized-messages.ts, GutterMarkRun.tsx, src/features/conversation/GutterMark.tsx | Alles als volle Nachricht. | 2 | offen |
| Ankunfts-Vorschau an der Randmarke | Neue minimierte Nachricht springt kurz neben die Marke. | src/features/messages/GutterArrivalCallout.tsx, use-gutter-arrival-preview.ts | Nicht vorhanden. | 2 | offen |
| Lange Threads per Tastatur | ↑ im leeren Feld wählt die neueste Nachricht, ↓ folgt neuen. | src/features/messages/use-message-selection.ts, use-reading.ts | Nicht vorhanden. | 2 | offen |
| Nachrichtenlinks öffnen | Buzz-Link öffnet die Nachricht im Kanal, Thread darüber. | src/features/messages/use-message-opening.ts, src/features/conversation/MessageLink.tsx | Sprung mit Hervorhebung aus Eingang/Erinnerung, Buzz-Links im Text öffnen extern. | 2 | offen |
| Weblinks | Rechtsklick öffnen/kopieren, manche im Buzz-Panel. | src/features/conversation/LinkPanelMenuItem.tsx | Öffnen im Browser (wie Option „Open links in your browser“). | 2 | fertig |
| Erwähnungs-Chips in Nachrichten | `@Name` als Chip, gestrichelt wenn nicht benachrichtigt. | src/features/messages/profile-mentions.ts, src/features/conversation/InlineText.tsx | Chip mit Bild und Namen aus dem p-Tag (Person Pille, Agent eckiger); ohne p-Tag bleibt `@Name` Text. Gestrichelt für Nicht-Benachrichtigte fehlt. | 2 | fertig |
| Team-Tag-Hover | Hover zeigt, welche Agenten ein Team-Tag erreicht hat. | src/bundled/mentions/TeamMentionAvatars.tsx | Nicht vorhanden. | 2 | offen |
| Tipp-Anzeige empfangen | kind 20002, Tags `h` plus optional `e` root/reply, leerer Inhalt, 8 s sichtbar. | src/features/relay/typing.ts, typing-protocol.ts, src/features/messages/TypingIndicator.tsx | kind 20002 nur live, geprüft wie Buzz (leerer Inhalt, ein h, e-Marker), 8 s ab Ereigniszeit, weg bei der Nachricht der Person (2 s Ruhe). Pille über dem Eingabefeld: „Mara schreibt“, „Mara und Tomás schreiben“, „… und N weitere schreiben“; Thread und Kanal getrennt. | 2 | fertig |
| Tipp-Anzeige senden | Eigenes Tippen als kind 20002, 2 s Ruhe nach dem Senden. | src/features/messages/useTypingBroadcast.ts | Bei echter Textänderung mit Text, höchstens alle 3 s je Ort, nur Ort (h, im Thread e root „reply“), nie Text; nur mit Alex' Schlüssel. Nur gegen Fake-Relay geprüft. | 2 | fertig |
| Arbeitende Agenten | Anzeige, welche Agenten gerade an etwas arbeiten. | src/bundled/channels/working-agents.ts, WorkingAgentsBadge.tsx | Buzz' Rückfall-Signal: Tippen eines Agenten (Relay-Rolle bot oder Profil). In der Liste „Kira arbeitet“ mit Gesicht und Punkten, in der Seitenleiste 26×15-Punkte-Badge (Kanal und seine Threads). Buzz' Telemetrie (kind 24200) und lokale Läufe fehlen. Grund: Agenten-Ausführung. | 2 | fertig |
| Präsenz und Status | Online-Präsenz (kind 20001) und Status mit Emoji (kind 30315). | src/features/presence/presence.ts, src/features/user-status/StatusDisplay.tsx | Nicht vorhanden. | 2 | offen |
| Mitteilungen öffnen die Nachricht | Klick auf Erwähnung/DM öffnet sie mit Cursor im Composer. | src/features/messages/use-message-opening.ts | Eingang öffnet Buzz-Nachricht mit Antwortfeld. | 2 | fertig |
| Temporäre Chats und Modellwahl | Chats archivieren nach Zeit, Uhr im Kopf, Modell-Picker. | src/bundled/channels/archive-countdown.ts, src/features/messages/ComposerModels.tsx | Nicht vorhanden. Grund: Solo-Chats mit lokalen Agenten. | — | bewusst nicht |
| PR mit Chat verknüpfen, PR-Panel, Dateien prüfen | GitHub-Plugin-Funktionen an Nachrichten und im Panel. | src/bundled/github | Nicht vorhanden. Grund: GitHub-Plugin. | — | bewusst nicht |
| GitHub-Code-Links | Dateiname, Panel mit Datei, Zeilenkarte. | src/bundled/github | Normale Links. Grund: GitHub-Plugin. | — | bewusst nicht |
| Charts | `buzz-chart`-Codeblock zeichnet Diagramm. | src/bundled/charts | Codeblock als Text. Grund: Charts-Plugin. | — | bewusst nicht |
| Nachricht melden | Report-Dialog. | src/features/messages/ReportMessageDialog.tsx | Nicht vorhanden. Grund: Community-Verwaltung, Moderation. | — | bewusst nicht |

## Phase 2: Saved (Merken und Erinnern)

| Funktion | Buzz-Verhalten | Quelle | Jeff heute | Phase | Status |
|---|---|---|---|---|---|
| Nachricht speichern (Lesezeichen) | Lesezeichen speichert, erneut entfernt; verschlüsselt auf dem Relay (kind 30300). | src/bundled/reminders/SaveToggle.tsx, src/features/relay/reminders.ts | Lesezeichen in der Hover-Leiste (gedrückt, wenn gemerkt), Marke nach der Uhrzeit (Wecker mit Fälligkeit); Alex' eigene 30300-Einträge, NIP-44 an ihn selbst; Wieder-Merken öffnet den alten Eintrag samt Label; unlesbare Einträge werden nie überschrieben. | 2 | fertig |
| Remind me mit Zeit | ⋯ → Remind me, mit Notiz und freier Zeit. | src/bundled/reminders/RemindMenu.tsx, ItemEditor.tsx | ⋯ → „Erinnern …“ mit Buzz' fünf Zeiten (30 Min., 1 h, 3 h, morgen 9:00, nächsten Montag 9:00) und der Uhrzeit daneben; Jeff-Erinnerung, fällig im Eingang. Nicht in Buzz synchron (Buzz-Saved kind 30300 fehlt), keine Notiz/freie Zeit. | 2 | offen |
| Speichern und ungelesen lassen | ⋯ → Save and mark unread. | src/bundled/reminders/index.tsx | Nicht vorhanden. | 2 | offen |
| Saved-Liste | „Due now“ und „Later“, Filter nach Label oder Completed. | src/bundled/reminders/RemindersPage.tsx, model.ts | Fällige Erinnerungen erscheinen im Eingang. | 2 | offen |
| Label ändern | Chip To-do, Follow up, Keep an der Zeile. | src/bundled/reminders/RemindersPage.tsx | Nicht vorhanden. | 2 | offen |
| Erledigte löschen | ⋯ → Delete und „Delete all“ mit 15 s Undo. | src/bundled/reminders/RemindersPage.tsx, saving.ts | Nicht vorhanden. | 2 | offen |
| Automatisches Label und Zeit | Decisions-Provider wählt Label und Erinnerungszeit. | src/bundled/reminders/suggest.ts | Nicht vorhanden. Grund: Builderlab/Decisions-Plugin. | — | bewusst nicht |
| Agent speichert Notiz | Eigener Agent speichert Notiz oder Nachricht. | src/bundled/reminders/tools.ts | Nicht vorhanden. Grund: Agenten-Ausführung. | — | bewusst nicht |

## Phase 3: Composer, Suche, Aktivität, Kanäle, Canvas

| Funktion | Buzz-Verhalten | Quelle | Jeff heute | Phase | Status |
|---|---|---|---|---|---|
| @-Picker für Personen und Agenten | Picker benachrichtigt die Gewählten per `p`-Tag. | src/bundled/mentions/MentionPicker.tsx, MentionCompletion.tsx | Picker mit Personen und Agenten, Server setzt `p`-Tags per Namensabgleich. | 3 | fertig |
| Erwähnungs-Chips im Composer | Gewählte Erwähnung wird Chip, gestrichelt wenn nicht benachrichtigt. | src/features/messages/mention-draft.ts, RichComposerInput.tsx | Klartext `@Name`. | 3 | offen |
| Eigene Agenten treten bei Erwähnung bei | Mit Undo. | src/features/messages/useBringAgents.tsx, agent-add-undo.ts | Nicht vorhanden. Grund: Agenten-Verwaltung. | — | bewusst nicht |
| Hinweis auf Nicht-Mitglieder | Zeile über dem Composer, „Add when I send“. | src/features/messages/useOutsideMentions.tsx, OutsideReferenceNotice.tsx | Nicht vorhanden. | 3 | offen |
| Stille Erwähnung `@.` | Nennt jemanden ohne Benachrichtigung. | src/features/messages/quiet-mentions.ts | Nicht vorhanden. | 3 | offen |
| Team erwähnen | Ein Tag mit Teamnamen benachrichtigt jedes Mitglied. | src/features/messages/team-chips.ts, src/features/relay/team-mentions.ts | Nicht vorhanden. | 3 | offen |
| Eingefügte @handles als Chips | Exakt passende Handles werden Chips. | src/features/messages/pasted-handles.ts, pasted-mentions.ts | Bleiben Text. | 3 | offen |
| Eingefügte Tabellen | Tabelle bis 1.000 Zellen wird Markdown-Tabelle. | src/features/messages/composer-clipboard.ts | Bleibt Klartext. | 3 | offen |
| `#` Kanal verlinken | Kanal-Vervollständigung im Composer. | src/bundled/channels/ChannelCompletion.tsx, src/features/conversation/channel-reference.ts | „#“ bietet Alex' Kanäle an (Anfang zuerst, dann zuletzt aktiv); gewählt geht „#name“ als Buzz-Link `[\#name](buzz://channel/id)` hinaus; in Nachrichten ein „#name“-Chip, der den Kanal öffnet. | 3 | fertig |
| `!` Ordner und `/` Skills | Ordner und Skills für eigene Agenten. | src/bundled/mentions/FolderCompletion.tsx, SkillCompletion.tsx | Nicht vorhanden. Grund: lokaler Buzz-Host und Agenten. | — | bewusst nicht |
| Emoji im Composer | `:name:`-Vervollständigung und Emoji-Picker, auch Community-Emoji. | src/bundled/emoji/EmojiCompletion.tsx, EmojiPicker.tsx | „:name“ mit Buzz' Rangfolge (Kürzel, Namen, Stichwörter, unscharf) aus @emoji-mart/data; Tab/Enter nimmt, Esc lässt stehen. Community-Emoji und der große Picker fehlen. | 3 | offen |
| Emoticons zu Emoji | `:D`, `;)`, `<3` werden beim Leerzeichen Emoji. | src/features/messages/composer-emoticons.ts | Buzz' Tabelle: „:D“, „;)“, „<3“ … werden beim Leerzeichen Emoji, nicht in Code, „8)“ nicht als Klammerende. | 3 | fertig |
| Markdown formatiert beim Tippen | Formatierung live im Feld, Zitat-Verhalten. | src/features/messages/RichComposerInput.tsx, composer-markdown.ts | Klartextfeld, Markdown erst in der Nachricht. | 3 | offen |
| Formatierungsleiste | Werkzeuge für Fett, Kursiv, Link, Liste, Code. | src/features/messages/ComposerFormattingTools.tsx, ComposerLinkDialog.tsx | Nicht vorhanden. | 3 | offen |
| ⌘A lässt Agenten-Tags stehen | Leert den Text ohne die Agenten am Anfang. | src/features/messages/composer-kept-agents.ts | Nicht vorhanden. | 3 | offen |
| Fokus zurück in den Composer | Klick daneben oder ⌘L setzt den Cursor ins Feld. | src/features/messages/MessageComposer.tsx | Nicht vorhanden: Buzz nimmt ⌘L, in Jeff ist ⌘L der Browser. | 3 | offen |
| Anhänge einfügen und ziehen | Einfügen oder Ziehen, Anhangreihe über dem Feld. | src/features/messages/ComposerAttachments.tsx, use-file-drop.ts | Büroklammer, Einfügen und Ziehen, Chips mit Vorschau. | 3 | fertig |
| Audio zu AAC | Audiodateien werden `.m4a` und spielen inline. | src/features/relay/voice-media.ts | Server wandelt Video/Audio in H.264/AAC. | 3 | fertig |
| Entwurf je Ort | Entwurf pro Gespräch, alle offenen Felder teilen ihn. | src/features/messages/draft-places.ts, ComposerRecoveryNotice.tsx | Entwurf je Kanal/Thread im localStorage. | 3 | fertig |
| Entwurf je DM-Empfängerkreis | Neue DM merkt einen Entwurf je Empfänger-Set. | src/features/direct-messages/NewMessage.tsx | Keine neue DM möglich. | 3 | offen |
| Linkvorschau im Entwurf | Vorschauen über dem Feld, × sendet als `<…>`. | src/features/messages/ComposerLinkPreviews.tsx | Nicht vorhanden. | 3 | offen |
| Später senden | Uhr-Knopf, Vorschläge und freie Zeit (kind 30360); wird sichtbar, sobald das Relay es meldet (wie Buzz). | src/features/messages/ScheduleSend.tsx, src/features/relay/scheduled-sends-protocol.ts | Nicht vorhanden; Relay meldet kein `send_later` in NIP-11. | 3 | Relay kann es nicht |
| Geplante Nachrichten verwalten | Zeile über dem Feld, Liste „Scheduled“, jetzt senden, Undo; wird sichtbar, sobald das Relay es meldet (wie Buzz). | src/features/messages/ScheduledMessages.tsx, src/bundled/scheduled/ScheduledPage.tsx | Nicht vorhanden. | 3 | Relay kann es nicht |
| GIFs | GIF-Picker über KLIPY; wird sichtbar, sobald das Relay es meldet (wie Buzz). | src/bundled/emoji/GifPicker.tsx, src/features/relay/gif-capability.ts | Nicht vorhanden; Relay meldet kein `buzz-gif` in NIP-11. | 3 | Relay kann es nicht |
| Eigene Ansichten und Panels | Plugin-Ansicht und Chat mit eigenem Entwurf. | src/features/panels | Nicht vorhanden. Grund: Plugins. | — | bewusst nicht |
| Drafts & sent | Plugin listet Entwürfe und Gesendetes. | src/bundled/drafts-sent | Nicht vorhanden. Grund: Drafts-&-sent-Plugin. | — | bewusst nicht |
| Suche im Gespräch (⌘F) | Text im ganzen Gespräch finden, auch nicht gerenderte Teile. | src/app/shell/PageSearch.tsx, FindInPage.tsx | ⌘F öffnet die Leiste oben rechts im Gespräch (im Thread, wenn der Fokus dort ist); alle Treffer markiert, der aktuelle stärker, „i / n“, Enter/⇧Enter, Esc gibt den Fokus zurück. Sucht in den geladenen Nachrichten. | 3 | fertig |
| Globale Suche (⌘K) | Nachrichten, Kanäle, Personen in der Top-Leiste. | src/app/shell/SearchResults.tsx, useSearchMessages.ts | ⌘⇧K ins Suchfeld der Seitenleiste (⌘K bleibt Jeffs Eingang): Kanäle, Personen (bestehende DMs) und Nachrichten mit markierten Wörtern; Pfeile und Enter; ein Treffer öffnet die Nachricht, ältere laden nach. Nachrichten aus Jeffs Speicher und der NIP-50-Suche des Relays (nur lesen). | 3 | fertig |
| Suchfilter | `from:`, `from:people`/`agents`, `in:#`, `in:@`, `before:`, `after:`, `"Phrase"`, `-Wort`, `?`, Tab. | src/app/shell/useSearchChips.ts, SearchFilterGuide.tsx | Buzz' Parser unverändert: from: (me, people, agents, Name), in: (#kanal, @Person), before:, after:, on:, during:, „Phrase“, -Wort; Filterhilfe beim leeren Feld. | 3 | fertig |
| Unscharfe Suche auf dem Gerät | Findet sofort aus empfangenen Nachrichten, auch Buchstabenfolgen. | src/features/search/device-index.ts, fuzzy | Jeffs Speicher findet sofort, aber nach Wortanfängen, nicht unscharf. | 3 | offen |
| Personen in der Suche | Person öffnet DM oder neue Nachricht, Bekannte zuerst. | src/features/search/people-rank.ts, src/app/shell/usePersonDirectory.ts | Bestehende DMs nach Namen; eine neue DM gibt es noch nicht. | 3 | offen |
| `ask:` an Agenten | Suchanfrage als neuer Chat an den Standard-Agenten. | src/app/shell/SearchResults.tsx | Nicht vorhanden. Grund: Agenten-Ausführung. | — | bewusst nicht |
| Voice Jump | Sprachsuche öffnet Seite oder Gespräch. | src/bundled/voice-jump | Nicht vorhanden. Grund: Voice-Jump-Plugin. | — | bewusst nicht |
| Aktivitätsansicht | Erwähnungen, DMs, Antworten und Reaktionen gesammelt, mit Absendern. | src/bundled/inbox/InboxPage.tsx, InboxRow.tsx, src/features/relay/inbox.ts | Eingang zeigt Buzz-DMs, Erwähnungen und gefolgte Threads, keine Reaktionen. | 3 | offen |
| Aktivitätsfilter | Filter nach Art der Aktivität. | src/bundled/inbox/InboxFilters.tsx | Nicht vorhanden. | 3 | offen |
| Antworten in der Aktivität | Vorschau mit Antwortfeld an Ort und Stelle. | src/bundled/inbox/InboxPreview.tsx | Eingang bietet Jeffs Antwortentwurf, sonst Sprung in Buzz. | 3 | offen |
| Aktivität: gelesen/ungelesen, folgen | Rechtsklick markiert gelesen/ungelesen, folgt oder entfolgt. | src/bundled/inbox/InboxPage.tsx, src/features/relay/thread-follows.ts | Wegräumen im Eingang markiert gelesen; kein Ungelesen. | 3 | offen |
| Kanalkopf mit Mitgliedern | Mitglieder-Avatare im Kopf verwalten Mitglieder, Zugang, Rollen. | src/bundled/channels/ChannelMemberAvatars.tsx, ChannelMembersDialog.tsx, MemberAdministration.tsx | Drei Gesichter und Zahl vor dem Pin; Klick zeigt die Mitgliederliste (Menschen zuerst, Alex „Du“, Agenten zuletzt). Verwalten bleibt in Buzz (Relay-Schreiben). | 3 | fertig (nur lesen) |
| Thema im Kanalkopf | Beschreibung/Thema des Kanals im Kopf. | src/bundled/channels/ChannelHeaderIdentity.tsx | NIP-29 `about` (39000) leise nach dem Titel, einzeilig gekürzt, ganzer Text als Tooltip. | 3 | fertig |
| Kanaldetails | „View channel details“ mit Name, Beschreibung, Zugang. | src/bundled/channels/ChannelSettingsPanel.tsx, ChannelDetailsEditor.tsx, ChannelGeneralAccess.tsx | Nicht vorhanden. | 3 | offen |
| Neuer Kanal | Offen oder privat anlegen, Vorgabe privat einstellbar. | src/bundled/channels/CreateChannelDialog.tsx, src/features/channels/new-channel-privacy-preference.ts | Nicht vorhanden. | 3 | offen |
| Neue DM / Gruppen-DM | Empfänger wählen, neue Unterhaltung. | src/features/direct-messages/NewMessage.tsx, RecipientPicker.tsx | Nur bestehende DMs. | 3 | offen |
| Kanal beitreten | Offene Kanäle finden und beitreten. | src/features/messages/ChannelJoinNotice.tsx, src/features/channels/usePublicChannelSearch.ts | Zeigt nur Kanäle, in denen Alex Mitglied ist. | 3 | offen |
| Kanal verlassen | Über Kanalaktionen verlassen. | src/bundled/channels/ChannelLifecycleActions.tsx, ChannelLifecycleDialog.tsx | Nicht vorhanden. | 3 | offen |
| Kanal archivieren | Archivierte Kanäle sind nur lesbar, Admins heben auf. | src/bundled/channels/ChannelLifecycleMenu.tsx, src/features/relay/channel-lifecycle.ts | Nicht vorhanden. | 3 | offen |
| Canvas ansehen | „View canvas“ im Kopf, Start über Kanalaktionen. | src/bundled/channels/CanvasView.tsx, canvas-panel.tsx | Dokument-Symbol im Kopf nur, wenn ein Canvas gespeichert ist (neuestes Kind 40100 mit h-Tag); die Seitenspalte zeigt ihn als Markdown mit „Zuletzt gespeichert von …“. Ein Thread übernimmt die Spalte, Esc schließt. | 3 | fertig (nur lesen) |
| Canvas bearbeiten | Modus „Editing“ mit Formatwerkzeugen. | src/bundled/channels/CanvasEditor.tsx | Nicht vorhanden; Jeff zeigt den Canvas nur. Schreiben ginge aufs Relay als Alex. | 3 | offen (später, nur auf Klick) |
| Canvas als Markdown-Quelle | „Markdown source“ im Editing-Modus. | src/bundled/channels/CanvasEditor.tsx | Nicht vorhanden; Jeff zeigt den Canvas nur. Schreiben ginge aufs Relay als Alex. | 3 | offen (später, nur auf Klick) |
| Canvas-Versionen | Version wählen, Änderungen prüfen, „Restore“. | src/bundled/channels/CanvasHistory.tsx, CanvasRevisionMenu.tsx, CanvasRevisionDiff.tsx | Nicht vorhanden; Jeff zeigt den Canvas nur. Schreiben ginge aufs Relay als Alex. | 3 | offen (später, nur auf Klick) |
| Huddles | Sprach-/Videoanrufe im Kanal. | src/bundled/huddles | Nicht vorhanden. Grund: Huddles. | — | bewusst nicht |
| Workflows | Automationen und Webhooks. | src/bundled/workflows | Nicht vorhanden. Grund: Workflows. | — | bewusst nicht |

## Jeff-eigen

| Funktion | Buzz-Verhalten | Quelle | Jeff heute | Phase | Status |
|---|---|---|---|---|---|
| Jeff fragen | Kein Gegenstück. | — | Kleines Gespräch mit Jeff über Kanal, Thread oder Nachricht; Entwurf landet im Composer. | — | fertig |
| Session aus Thread starten | Kein Gegenstück. | — | Startet eine Jeff-Session mit dem Thread als Material, rechts im Thread-Platz. | — | fertig |
| Erinnerungen | Buzz hat Saved (oben). | — | Jeff-Erinnerung in 1 h, heute Abend, morgen 9:00; fällig im Eingang. | — | fertig |
| Thread folgen | Buzz folgt Threads in Activity. | — | Neue Antworten gefolgter Threads kommen in den Eingang. | — | fertig |
| Lesestand-Sync | Buzz synchronisiert über eigene Clients. | — | Gelesen in Jeff ist gelesen in Buzz (kind 30078 `read-state`), Zähler folgen Buzz. | — | fertig |
| Upload mit Umwandlung | Buzz wandelt Audio mit FFmpeg. | — | Server prüft Codecs, wandelt Video/Audio in H.264/AAC, verkleinert große Videos. | — | fertig |
