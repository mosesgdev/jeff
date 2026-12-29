// One store for the app: config, sessions (live), the mail Eingang and what Alex already did with it.
import Foundation
import Observation

@MainActor @Observable
final class Store {
  var config: AppConfig?
  var sessions: [Session] = [] { didSet { index = SessionIndex(sessions) } }
  /// The sessions by id and by parent, rebuilt once per change: lists look up here, never search per row.
  private(set) var index = SessionIndex()
  var mail: [MailThread] = []
  /// Mail that came in without anything to do (the Mac's "N weitere ohne Handlungsbedarf").
  var quiet = 0
  private var waAt = 0.0
  var marks: EingangState?
  var ein: [String: EinMark] = [:]
  var buzzInbox: [BuzzInboxEntry] = []
  var wa: [WaChat] = []
  var reminders: [Reminder] = []
  var ops: OpsLearned?
  /// WhatsApp sends agents prepared, waiting for Alex' Senden (server/whatsapp/outbox.ts).
  var waOut: [WaOutItem] = []
  /// Buzz people's pictures by name, for faces on Eingang cards whose message carries none.
  var faces: [String: String] = [:]
  /// Ticks every 30 s so due reminders and fresh failures come and go like on the Mac.
  var clock = Date().timeIntervalSince1970 * 1000
  var online = false
  /// The session list has come in at least once (a tapped notice on a cold start waits for it).
  var sessionsLoaded = false
  /// Bumped on every new or changed Buzz message (live), so open Buzz pages reload.
  var buzzTick = 0
  /// Today for the start page (Core/Tag.swift).
  let tag = TagModel()
  /// Bumped when the calendar or the plan changed on the server (live calendar.changed / plan.changed): the Kalender reloads.
  var calTick = 0
  /// What a running Hermes turn does right now (session.activity: a tool name, "denkt nach", "schreibt"), by session id.
  var activity: [String: String] = [:]
  /// What Alex sent, by session id, until the history has it (Core/SentNow.swift), and his stored messages at each
  /// session's last read.
  var sent: [String: [Sent]] = [:]
  @ObservationIgnored var storedUsers: [String: Int] = [:]
  /// Bumped on every full reload (reconnect, back in front), so open transcripts read their history again.
  var reloads = 0
  var error: String?
  /// Projects, meetings and documents per Bereich (and per "area|project" for documents), loaded when a Bereich
  /// is shown and again on every reconnect, return to the front and live change.
  var projects: [String: ProjectList] = [:]
  /// Hermes' slash commands per profile (Core/Slash.swift).
  var commands: [String: [SlashCommand]] = [:]
  var meetings: [String: [MeetingRow]] = [:]
  var docs: [String: [VaultDoc]] = [:]
  /// The Bereich's facts ("Gemerkt") and each project's page ("Projektkontext"), keyed like `docs`.
  var facts: [String: [Fact]] = [:]
  var pages: [String: ProjectPage] = [:]
  /// A project's Claude artifacts from its sessions' answers, newest first (server/projects/artifacts.ts).
  var artifacts: [String: [ProjectArtifact]] = [:]
  /// One session's own artifacts, by its id (Views/Wege.swift).
  var sessionArtifacts: [String: [ProjectArtifact]] = [:]
  /// Why the last load got nothing (the iPad says it, Views/PadFrame.swift).
  private(set) var door: Door?
  private var liveTask: Task<Void, Never>?

  func area(_ id: String?) -> Area? { config?.areas.first { $0.id == id } }

  /// The Eingang exactly as the Mac counts it (Core/Eingang.swift).
  var eingang: [EinItem] {
    // A plain answer Alex has read is not in it (Core/ReadState.swift); an open session keeps its card until he leaves.
    Eingang.need(sessions: sessions.filter { !ReadState.isReadAnswer(ReadHold.shared.view($0)) }, mail: mail, buzz: buzzInbox, wa: wa, reminders: reminders, ops: ops, waOut: waOut.filter { $0.id != waHeld }, marks: ein, now: clock)
  }
  var mailWaiting: [MailThread] { mail.filter { !(marks?.hidden($0.key) ?? false) }.sorted { $0.last_at < $1.last_at } }
  var count: Int { eingang.count }
  /// Something waits for Alex by the watch's rule (Core/WatchBridge.swift WatchRules): the complication's hat.
  var watchNeed: Bool { !WatchRules.items(sessions, now: clock).isEmpty }

  func start() {
    guard liveTask == nil else { return }
    // The last list at once (Caches), until the server's comes: a cold start shows Home without waiting for the net.
    Task {
      guard let (c, l) = await ListCache.load(), !sessionsLoaded, sessions.isEmpty else { return }
      if config == nil { config = c }
      sessions = l.sessions
      Perf.mark("sessions first (cache)")
    }
    Task { await refresh() }
    Task { [weak self] in
      while !Task.isCancelled {
        try? await Task.sleep(nanoseconds: 30_000_000_000)
        self?.clock = Date().timeIntervalSince1970 * 1000
      }
    }
    liveTask = Task { [weak self] in
      // Each (re)connect loads everything again: what changed while the stream was down (the phone asleep,
      // the app in the background) never comes as an event, and the list would keep the old states.
      for await e in Live.events(online: { ok in Task { @MainActor in
        self?.online = ok
        // The stream's hello brings the session list itself (server/sessions: session.list), so this load skips it.
        if ok { await self?.refresh(sessions: false) }
      } }) {
        await self?.handle(e)
      }
    }
  }

  @ObservationIgnored private var loading: Task<Void, Never>?
  @ObservationIgnored private var loadingSince = 0.0

  /// Everything again (launch, back in front, reconnect, pull to refresh). Triggers that come together (the launch,
  /// the app turning active and the stream connecting, all within a second) share one load instead of three.
  /// `sessions: false`: the stream just connected and its hello carries the list.
  func refresh(sessions withSessions: Bool = true) async {
    if let t = loading {
      let fresh = Date().timeIntervalSince1970 - loadingSince < 2
      await t.value
      if fresh { return }
    }
    let t = Task { await load(sessions: withSessions) }
    loading = t
    loadingSince = Date().timeIntervalSince1970
    await t.value
    if loading == t { loading = nil }
  }

  private func load(sessions withSessions: Bool) async {
    let t0 = Perf.on ? Date() : nil
    Perf.mark("refresh start")
    async let c = Self.configTry()
    async let s = withSessions ? try? Self.sessionList() : nil
    async let m = try? API.get("/api/mail/eingang", as: MailEingang.self)
    // One request for both views of the Eingang's marks.
    async let k = try? Self.eingangState()
    async let b = try? API.get("/api/buzz/inbox", as: [BuzzInboxEntry].self)
    async let w = try? API.get("/api/wa/chats", as: WaState.self)
    async let r = try? API.get("/api/reminders", as: [Reminder].self)
    async let o = try? API.get("/api/ops/learned", as: OpsLearned.self)
    async let x = try? API.get("/api/wa/outbox", as: WaOutbox.self)
    let ((cc, why), ss, mm, ke, bb, ww, rr, oo, xx) = await (c, s, m, k, b, w, r, o, x)
    let kk = ke?.0, ee = ke?.1
    if let t0 { Perf.note("refresh fetched", ms: Date().timeIntervalSince(t0) * 1000) }
    if let cc { config = cc }
    if let ss { if !sessionsLoaded { Perf.mark("sessions first (refresh)") }; setSessions(ss.sessions) }
    if let mm { mail = mm.items; quiet = mm.quiet ?? 0 }
    if let kk { marks = kk }
    if let ee { ein = ee.items }
    if let bb { buzzInbox = bb }
    if let ww { wa = ww.chats }
    if let rr { reminders = rr }
    if let oo { ops = oo }
    if let xx { waOut = xx.items }
    clock = Date().timeIntervalSince1970 * 1000
    reloads += 1
    Task { await loadFaces() }
    Task { await reloadBereiche() }
    Task { await tag.load() }
    door = why
    error = cc == nil ? "Jeff ist gerade nicht erreichbar." : nil
    if let t0 { Perf.note("refresh done", ms: Date().timeIntervalSince(t0) * 1000) }
  }

  /// A whole list from the server (a load or the stream's hello). An unchanged list is not set again (no new render).
  private func setSessions(_ l: [Session]) {
    if l != sessions { sessions = l }
    sessionsLoaded = true
  }

  /// The session list, decoded off the main actor, without the long answers of finished sessions (`?lite=1`: the
  /// phone shows an answer only while it waits for Alex; a session that changes comes whole on the stream). The
  /// bytes go to the cache for the next cold start.
  nonisolated private static func sessionList() async throws -> SessionList {
    let data = try await API.raw(URLRequest(url: API.url("/api/sessions?lite=1")))
    let l = try Perf.measure("decode /api/sessions", "\(data.count)B") { try JSONDecoder().decode(SessionList.self, from: data) }
    ListCache.save(sessions: data)
    return l
  }
  nonisolated private static func configTry() async -> (AppConfig?, Door?) {
    do { return (try await configRaw(), nil) } catch { return (nil, (error as? APIError)?.door) }
  }
  nonisolated private static func configRaw() async throws -> AppConfig {
    let data = try await API.raw(URLRequest(url: API.url("/api/config")))
    let c = try JSONDecoder().decode(AppConfig.self, from: data)
    ListCache.save(config: data)
    return c
  }
  nonisolated private static func eingangState() async throws -> (EingangState, EinState) {
    let data = try await API.raw(URLRequest(url: API.url("/api/eingang/state")))
    return try Perf.measure("decode /api/eingang/state", "\(data.count)B") {
      (try JSONDecoder().decode(EingangState.self, from: data), try JSONDecoder().decode(EinState.self, from: data))
    }
  }
  /// A live event's payload, decoded off the main actor (a session list is ~0.3 MB).
  nonisolated private static func decode<T: Decodable & Sendable>(_ t: T.Type, _ data: Data) async -> T? {
    try? JSONDecoder().decode(t, from: data)
  }

  // MARK: Projekte, Meetings, Dokumente (server/projects, server/meetings)

  func loadProjects(_ area: String) async {
    guard var l = try? await API.get("/api/projects?area=\(API.q(area))", as: ProjectList.self) else { return }
    #if DEBUG
    // Debug builds only: `JeffMockClosed <project id>` shows that project as closed (screenshots without closing one).
    if let m = UserDefaults.standard.string(forKey: "JeffMockClosed"), !m.isEmpty {
      for i in l.projects.indices where l.projects[i].id == m && l.projects[i].closed == nil { l.projects[i].closed = Date().timeIntervalSince1970 * 1000 }
    }
    // Debug builds only: `JeffMockEmpty <project id>` adds an open project without sessions to this Bereich, in memory
    // (screenshots of an empty project; nothing is created on the server).
    if let m = UserDefaults.standard.string(forKey: "JeffMockEmpty"), !m.isEmpty, !l.projects.contains(where: { $0.id == m }) {
      l.projects.append(Project(id: m, area: area, name: "Leeres Testprojekt", path: "", updated: Date().timeIntervalSince1970 * 1000))
    }
    #endif
    projects[area] = l
  }
  func loadMeetings(_ area: String) async {
    struct L: Decodable { let meetings: [MeetingRow] }
    if let l = try? await API.get("/api/meetings?area=\(API.q(area))", as: L.self) { meetings[area] = l.meetings }
  }
  func loadDocs(_ area: String, _ project: String?) async {
    struct L: Decodable { let documents: [VaultDoc] }
    let q = "/api/documents?area=\(API.q(area))" + (project.map { "&project=\(API.q($0))" } ?? "")
    if let l = try? await API.get(q, as: L.self) { docs[Self.docKey(area, project)] = l.documents }
  }
  static func docKey(_ area: String, _ project: String?) -> String { "\(area)|\(project ?? "")" }

  /// Everything for one Bereich at once (when it is shown).
  func loadBereich(_ area: String) async {
    async let p: Void = loadProjects(area)
    async let m: Void = loadMeetings(area)
    async let d: Void = loadDocs(area, nil)
    async let f: Void = loadFacts(area)
    _ = await (p, m, d, f)
  }

  func loadFacts(_ area: String) async {
    struct L: Decodable { let facts: [Fact] }
    if let l = try? await API.get("/api/facts?area=\(API.q(area))", as: L.self) { facts[area] = l.facts }
  }

  /// A project's page (Ziel, Stand, Regeln, its facts).
  func loadPage(_ area: String, _ project: String) async {
    if let p = try? await API.get("/api/projects/page?area=\(API.q(area))&id=\(API.q(project))", as: ProjectPage.self) { pages[Self.docKey(area, project)] = p }
  }

  /// A project's artifacts (the server reads only sessions that changed since).
  func loadArtifacts(_ area: String, _ project: String) async {
    struct L: Decodable { let artifacts: [ProjectArtifact] }
    if let l = try? await API.get("/api/projects/artifacts?area=\(API.q(area))&project=\(API.q(project))", as: L.self) { artifacts[Self.docKey(area, project)] = l.artifacts }
  }

  /// What is already loaded, again (reconnect, back in front, a live change).
  private func reloadBereiche() async {
    for a in projects.keys { await loadProjects(a) }
    for a in meetings.keys { await loadMeetings(a) }
    for a in facts.keys { await loadFacts(a) }
    for k in pages.keys {
      let parts = k.split(separator: "|", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
      if parts.count > 1 { await loadPage(parts[0], parts[1]) }
    }
    for k in docs.keys {
      let parts = k.split(separator: "|", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
      await loadDocs(parts[0], parts.count > 1 && !parts[1].isEmpty ? parts[1] : nil)
    }
  }

  func createProject(_ area: String, _ name: String) async throws -> Project {
    let data = try await API.post("/api/projects", ["area": area, "name": name])
    let p = try JSONDecoder().decode(Project.self, from: data)
    await loadProjects(area)
    return p
  }
  func setProjectClosed(_ p: Project, _ closed: Bool) async throws {
    try await API.post("/api/projects/\(closed ? "close" : "reopen")", ["area": p.area, "id": p.id])
    await loadProjects(p.area)
  }
  func setProject(_ s: Session, _ project: String?) async throws {
    try await API.post("/api/sessions/\(API.esc(s.id))/project", ["project": project ?? ""])
    // At once here; the live echo brings the server's copy.
    if var c = sessions.first(where: { $0.id == s.id }) { c.project = project; replace(c) }
  }
  /// Into a Bereich (and one of its projects), or out of all: Alex's choice, it ends Jeff's own sorting.
  func move(_ s: Session, _ area: String?, _ project: String? = nil) async throws {
    var body: [String: any Sendable] = ["area": area.map { $0 as any Sendable } ?? NSNull()]
    if let project { body["project"] = project }
    replace(try JSONDecoder().decode(Session.self, from: try await API.post("/api/sessions/\(API.esc(s.id))/move", body)))
  }
  /// Back into the lists.
  func unarchive(_ s: Session) async throws {
    replace(try JSONDecoder().decode(Session.self, from: try await API.post("/api/sessions/\(API.esc(s.id))/archive", ["archived": false])))
  }
  func project(_ area: String?, _ id: String?) -> Project? {
    guard let area, let id else { return nil }
    return projects[area]?.projects.first { $0.id == id }
  }

  private func loadFaces() async {
    struct Person: Decodable { let name: String; let picture: String? }
    guard let cs = try? await API.get("/api/buzz/channels", as: [BuzzCommunity].self) else { return }
    var f: [String: String] = [:]
    for c in cs {
      for ch in c.channels where ch.dm { if let p = ch.picture { f[ch.label] = p } }
      if let ps = try? await API.get("/api/buzz/\(API.esc(c.community))/people", as: [String: Person].self) {
        for p in ps.values { if let pic = p.picture, !pic.isEmpty, f[p.name] == nil { f[p.name] = pic } }
      }
    }
    faces = f
  }

  private func handle(_ e: LiveEvent) async {
    await Perf.measure("live \(e.type)", "\(e.data.count)B") { await handleNow(e) }
  }

  private struct One: Decodable, Sendable { let session: Session }

  private func handleNow(_ e: LiveEvent) async {
    struct Gone: Decodable { let id: String }
    switch e.type {
    case "session.list":
      if let v = await Self.decode(SessionList.self, e.data) {
        if !sessionsLoaded { Perf.mark("sessions first (live)") }
        setSessions(v.sessions)
        ListCache.save(sessions: e.data)
      }
    case "session.changed":
      if let v = await Self.decode(One.self, e.data) {
        if Perf.on { Perf.mark(index[v.session.id] == v.session ? "session.changed same" : "session.changed differs") }
        upsert(v.session)
      }
    case "session.removed": if let v = try? JSONDecoder().decode(Gone.self, from: e.data) { sessions.removeAll { $0.id == v.id } }
    case "mail.changed":
      if let m = try? await API.get("/api/mail/eingang", as: MailEingang.self) { mail = m.items; quiet = m.quiet ?? 0 }
    case "eingang.draft":
      // A card's reply draft moved (Jeff started, finished or failed): Buzz and mail carry it (WhatsApp comes as wa.chats).
      struct D: Decodable { let key: String }
      let key = (try? JSONDecoder().decode(D.self, from: e.data))?.key ?? ""
      if key.hasPrefix("mail:"), let m = try? await API.get("/api/mail/eingang", as: MailEingang.self) { mail = m.items; quiet = m.quiet ?? 0 }
      if key.hasPrefix("buzz:") { buzzInbox = (try? await API.get("/api/buzz/inbox", as: [BuzzInboxEntry].self)) ?? buzzInbox }
      if key.hasPrefix("wa:") { wa = (try? await API.get("/api/wa/chats", as: WaState.self))?.chats ?? wa }
      drafting.remove(key)
    case "eingang.changed":
      if let (k, e) = try? await Self.eingangState() { marks = k; ein = e.items }
    case "wa.chats", "wa.chat":
      // WhatsApp groups can be busy: at most one reload every 5 s.
      let t = Date().timeIntervalSince1970
      guard t - waAt > 5 else { break }
      waAt = t
      wa = (try? await API.get("/api/wa/chats", as: WaState.self))?.chats ?? wa
    case "session.activity":
      struct A: Decodable { let id: String; let status: String? }
      if let a = try? JSONDecoder().decode(A.self, from: e.data) { activity[a.id] = a.status }
    case "reminders.changed": reminders = (try? await API.get("/api/reminders", as: [Reminder].self)) ?? reminders
    case "ops.changed": ops = (try? await API.get("/api/ops/learned", as: OpsLearned.self)) ?? ops
    case "wa.outbox": waOut = (try? JSONDecoder().decode(WaOutbox.self, from: e.data))?.items ?? waOut
    case "buzz.msg", "buzz.react", "buzz.read", "buzz.channels":
      buzzTick += 1
      buzzInbox = (try? await API.get("/api/buzz/inbox", as: [BuzzInboxEntry].self)) ?? buzzInbox
    case "projects.changed":
      struct P: Decodable { let area: String? }
      let a = (try? JSONDecoder().decode(P.self, from: e.data))?.area
      if let a, !a.isEmpty { await loadProjects(a); await loadMeetings(a); for k in docs.keys where k.hasPrefix(a + "|") { let pr = String(k.dropFirst(a.count + 1)); await loadDocs(a, pr.isEmpty ? nil : pr) } }
      else { await reloadBereiche() }
    case "meetings.changed":
      for a in meetings.keys { await loadMeetings(a) }
    case "calendar.changed", "plan.changed": calTick += 1; await tag.loadDay()
    case "zusagen.changed": await tag.loadZusagen()
    case "config.changed": config = (try? await API.get("/api/config", as: AppConfig.self)) ?? config
    default: break
    }
  }

  // Eingang marks, written exactly like the Mac (web/src/ui/eingang/store.ts act()): "done" with a snapshot
  // the Mac can show, "later" until tomorrow 08:00. Held 8 s with undo; the server tells every window.
  struct Held: Equatable { let id: String; let text: String; let t0: Date }
  var held: Held?
  @ObservationIgnored private var heldPrev: (id: String, value: Any?)?

  func mark(_ it: EinItem, later: Bool) async {
    let raw = try? await API.raw(URLRequest(url: API.url("/api/eingang/state")))
    let all = raw.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }?["items"] as? [String: Any] ?? [:]
    let prev = all[it.id]
    var v = prev as? [String: Any] ?? [:]
    let now = Date()
    if later {
      var c = Calendar.current.dateComponents([.year, .month, .day], from: now.addingTimeInterval(86_400))
      c.hour = 8
      v["later"] = (Calendar.current.date(from: c) ?? now).timeIntervalSince1970 * 1000
    } else {
      let f = DateFormatter(); f.dateFormat = "HH:mm"
      v["done"] = ["kind": "done", "at": f.string(from: now)]
      v["doneAt"] = now.timeIntervalSince1970 * 1000
      v["snap"] = snap(it)
    }
    // The phone shows the change at once; the live echo brings the server's copy.
    ein[it.id] = (try? JSONSerialization.data(withJSONObject: v)).flatMap { try? JSONDecoder().decode(EinMark.self, from: $0) } ?? ein[it.id]
    heldPrev = (it.id, prev)
    held = Held(id: it.id, text: later ? "Morgen um 8 wieder da" : "Erledigt", t0: now)
    do { try await API.post("/api/eingang/state", json: try JSONSerialization.data(withJSONObject: ["from": "ios", "items": [it.id: v]])) }
    catch { self.error = "Hat nicht geklappt: \(error.localizedDescription)"; await reloadMarks() }
    let t0 = now
    Task { [weak self] in
      try? await Task.sleep(nanoseconds: 8_000_000_000)
      if self?.held?.t0 == t0 { self?.held = nil }
    }
  }

  /// Senden / Verwerfen on an agent's WhatsApp card, like the Mac: the card goes at once, the decision is held 8 s
  /// with Rückgängig, then the server sends (or drops) it and tells the agent.
  @ObservationIgnored private var waHeldTask: Task<Void, Never>?
  var waHeld: String?
  func decideWa(_ o: WaOutItem, send: Bool) {
    waHeldTask?.cancel()
    let now = Date()
    waHeld = o.id
    heldPrev = nil
    held = Held(id: "wa:send:\(o.id)", text: send ? "Wird in 8 s gesendet" : "Verworfen", t0: now)
    waHeldTask = Task { [weak self] in
      try? await Task.sleep(nanoseconds: 8_000_000_000)
      guard !Task.isCancelled, let self else { return }
      if self.held?.t0 == now { self.held = nil }
      do {
        _ = try await API.post("/api/wa/outbox/decide", ["id": o.id, "send": send])
        self.waOut.removeAll { $0.id == o.id }
      } catch {
        self.error = "Nicht gesendet: \(error.localizedDescription)"
      }
      if self.waHeld == o.id { self.waHeld = nil }
    }
  }

  func undoHeld() async {
    if let id = waHeld, held?.id == "wa:send:\(id)" {
      waHeldTask?.cancel()
      waHeld = nil
      held = nil
      return
    }
    guard let p = heldPrev else { return }
    held = nil; heldPrev = nil
    if let d = try? JSONSerialization.data(withJSONObject: ["from": "ios", "items": [p.id: p.value ?? NSNull()]]) {
      _ = try? await API.post("/api/eingang/state", json: d)
    }
    await reloadMarks()
  }

  private func reloadMarks() async {
    if let (k, e) = try? await Self.eingangState() { marks = k; ein = e.items }
  }

  // MARK: Steuern (Core/Steer.swift): Alex tells Jeff in a card what to change about its draft. Sent the Mac's
  // Fokus way (web/src/ui/fokus/ops.ts focSay → POST /api/ask, one Jeff chat per item); the conversation and the
  // draft live in the item's state, so the Mac shows the same.

  /// What Alex typed per item, kept until it is sent: closing the field never loses it.
  var steerText: [String: String] = [:]
  /// Items whose "@Jeff" token Alex took away (backspace on the empty field). A send brings it back.
  var steerUntoken: Set<String> = []
  /// The card whose steer field is open (one at a time).
  var steerOpen: String?
  /// Sends from this phone that wait for Jeff.
  var steering: Set<String> = []
  /// Draft keys this phone asked Jeff for ("Entwurf schreiben", or Steuern on a card without a draft), until the
  /// server's next word on them.
  var drafting: Set<String> = []

  /// Jeff writes the card's reply draft now (server/eingang/replies.ts), also after a failure. Text only.
  func requestDraft(_ key: String) async {
    guard !drafting.contains(key) else { return }
    drafting.insert(key)
    do {
      try await API.post("/api/eingang/draft", json: try JSONSerialization.data(withJSONObject: ["key": key]))
    } catch {
      drafting.remove(key)
      self.error = "Entwurf ging nicht: \(error.localizedDescription)"
    }
  }

  #if DEBUG
  /// Debug builds only, `JeffSteerDemo 1`: the first card shows a draft and Steuern runs on this device only
  /// (state kept here, Jeff's answer canned), so screenshots never write into the real Eingang or ask Jeff.
  static var steerDemo: Bool { UserDefaults.standard.string(forKey: "JeffSteerDemo") == "1" }
  static let demoDraft = "Hi Maya,<br><br>Umsatz, Burn und Runway sind fertig, den Einstellungsplan für H1 ergänze ich heute. Den ganzen Entwurf hast du Mittwochabend.<br><br>Viele Grüße<br>Alex"
  var demoRaw: [String: [String: Any]] = [:]
  var demo: [String: EinMark] = [:]
  #endif

  /// Read-modify-write one item's whole state, like `mark` (the server replaces the item). Shows it at once;
  /// nil when the state could not be read or written (then nothing was clobbered).
  @discardableResult
  private func editItem(_ id: String, _ change: (inout [String: Any]) -> Void) async -> [String: Any]? {
    #if DEBUG
    if Self.steerDemo {
      var v = demoRaw[id] ?? ["text": Self.demoDraft]
      change(&v)
      demoRaw[id] = v
      demo[id] = (try? JSONSerialization.data(withJSONObject: v)).flatMap { try? JSONDecoder().decode(EinMark.self, from: $0) }
      return v
    }
    #endif
    guard let raw = try? await API.raw(URLRequest(url: API.url("/api/eingang/state"))),
          let top = (try? JSONSerialization.jsonObject(with: raw)) as? [String: Any] else {
      error = "Jeff ist gerade nicht erreichbar."
      return nil
    }
    var v = (top["items"] as? [String: Any])?[id] as? [String: Any] ?? [:]
    change(&v)
    ein[id] = (try? JSONSerialization.data(withJSONObject: v)).flatMap { try? JSONDecoder().decode(EinMark.self, from: $0) } ?? ein[id]
    do {
      try await API.post("/api/eingang/state", json: try JSONSerialization.data(withJSONObject: ["from": "ios", "items": [id: v]]))
      return v
    } catch {
      self.error = "Hat nicht geklappt: \(error.localizedDescription)"
      await reloadMarks()
      return nil
    }
  }

  func steer(_ it: EinItem, _ text: String) async {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !t.isEmpty, !steering.contains(it.id) else { return }
    steering.insert(it.id)
    defer { steering.remove(it.id) }
    let kept = steerText[it.id]
    steerText[it.id] = nil
    steerUntoken.remove(it.id)
    steerOpen = nil
    // The card's draft: Alex's or Jeff's edit in the item's state, else Jeff's reply draft from the source.
    let source = it.draft.map(RichText.fromText)
    var draft: String?
    var chat: String?
    let wrote = await editItem(it.id) { v in
      draft = v["text"] as? String ?? source
      var fx = v["fx"] as? [String: Any] ?? ["msgs": [Any](), "ch": [Any]()]
      chat = fx["chat"] as? String
      fx["msgs"] = (fx["msgs"] as? [Any] ?? []) + [["r": "u", "t": t, "at": Date().timeIntervalSince1970 * 1000, "steer": true] as [String: Any]]
      if fx["ch"] == nil { fx["ch"] = [Any]() }
      fx["busy"] = true
      v["fx"] = fx
    }
    // Not written: the text stays in the field for another try.
    guard wrote != nil else { steerText[it.id] = kept ?? t; return }

    var body: [String: any Sendable] = ["text": t, "context": steerContext(it, draft: draft), "title": it.title]
    if let chat { body["chat"] = chat }
    let answer = try? await ask(body)
    await editItem(it.id) { v in
      var fx = v["fx"] as? [String: Any] ?? [:]
      var msgs = fx["msgs"] as? [Any] ?? []
      var ch = fx["ch"] as? [Any] ?? []
      if fx["chat"] as? String == nil, let c = answer?.chat { fx["chat"] = c }
      let at = Date().timeIntervalSince1970 * 1000
      if let out = answer?.text {
        let cur = v["text"] as? String ?? source
        let r = Steer.read(out, hasDraft: cur != nil)
        if let d = r.draft {
          let after = RichText.fromMarkdown(d)  // like the Mac: the new text is plain, not tinted for good
          ch.append(["label": "Entwurf", "before": cur.map { $0 as Any } ?? NSNull(), "after": after] as [String: Any])
          v["text"] = after
          msgs.append(["r": "j", "t": r.note, "chg": ch.count - 1, "at": at] as [String: Any])
        } else {
          msgs.append(["r": "j", "t": r.note, "at": at] as [String: Any])
        }
      } else {
        msgs.append(["r": "j", "t": "Jeff ist gerade nicht erreichbar.", "err": true, "at": at] as [String: Any])
      }
      fx["msgs"] = msgs
      fx["ch"] = ch
      fx["busy"] = false
      v["fx"] = fx
    }
  }

  /// "Rückgängig" on Jeff's change i: the draft as before, that change and every later one undone.
  func steerUndo(_ it: EinItem, _ i: Int) async {
    await editItem(it.id) { Steer.undo(&$0, from: i) }
  }

  /// One turn with Jeff (server/hermes/ask.ts; it waits up to 180 s for his answer, longer than API's 20 s).
  private func ask(_ body: [String: any Sendable]) async throws -> (chat: String, text: String) {
    struct A: Decodable { let chat: String; let text: String }
    #if DEBUG
    if Self.steerDemo {
      try await Task.sleep(for: .seconds(2.5))
      return ("s:demo", "Ich habe den Stand pro Teil ausgeführt.\n<entwurf>Hi Maya,\n\nhier der Stand der CFO-Zusammenfassung:\n- **Umsatz**: fertig, mit Vergleich zum Plan\n- **Burn und Runway**: fertig, Runway 19 Monate\n- **Einstellungsplan H1**: ergänze ich heute\n\nDen ganzen Entwurf hast du Mittwochabend.\n\nViele Grüße\nAlex</entwurf>")
    }
    #endif
    var r = URLRequest(url: API.url("/api/ask"), timeoutInterval: 200)
    r.httpMethod = "POST"
    r.setValue("application/json", forHTTPHeaderField: "Content-Type")
    r.httpBody = try JSONSerialization.data(withJSONObject: body)
    let (data, res) = try await API.uploads.data(for: r)
    guard let code = (res as? HTTPURLResponse)?.statusCode, (200..<300).contains(code) else { throw APIError(message: "Jeff ist gerade nicht erreichbar.") }
    let a = try JSONDecoder().decode(A.self, from: data)
    return (a.chat, a.text)
  }

  /// The item as context for Jeff, line for line like the Mac's Fokus (focSay, the "ask Jeff" branch).
  private func steerContext(_ it: EinItem, draft: String?) -> String {
    let user = config?.user.name ?? "Alex"
    let kind = Self.kind(it)
    let hist = it.history.map { "\($0.author): \($0.text)" }.joined(separator: "\n")
    return [
      "Eingang-Ding: \(it.title)",
      "Art: \(kind)",
      draft.map { "Entwurf (in \(user)s Namen, noch nicht gesendet):\n\(RichText.toPlain($0))" } ?? "",
      kind == "chat" ? "Verlauf:\n\(hist)" : "",
      kind == "mail" ? "Mail:\n\(hist)" : "",
      "",
      "Du arbeitest mit \(user) an diesem Ding im Eingang der App. Antworte kurz, auf Deutsch, ohne Ausrufezeichen.",
      "Schreib Markdown. Einen Vorschlag für eine Nachricht setzt du allein in einen Block zwischen zwei Zeilen ``` (ohne Sprache); die App zeigt ihn als Entwurf zum Übernehmen.",
      draft != nil ? "Wenn du den Entwurf änderst: ein kurzer Satz, was du geändert hast, dann der ganze neue Entwurf zwischen <entwurf> und </entwurf>." : "",
      "Sende, poste oder ändere nichts außerhalb dieses Gesprächs. Das erledigt die App erst nach Alex' Ja.",
    ].filter { !$0.isEmpty }.joined(separator: "\n")
  }

  /// The Mac's item kind (web/src/ui/eingang/model.ts) for the phone's item.
  static func kind(_ it: EinItem) -> String {
    if it.id.hasPrefix("ses:") || it.id.hasPrefix("ops:proposal:") || it.id.hasPrefix("wa:send:") { return "decision" }
    switch it.logo {
    case "gmail": return "mail"
    case "buzz", "wa": return "chat"
    default: return "note"
    }
  }

  /// The item as the Mac's Item, so a done card still shows there after its source moved on.
  private func snap(_ it: EinItem) -> [String: Any] {
    var o: [String: Any] = ["id": it.id, "kind": "note", "title": it.title, "logo": it.logo, "person": it.person.isEmpty ? "Du" : it.person,
                            "since": it.since, "action": "Öffnen", "sends": false, "opens": true]
    if let a = it.area { o["area"] = a }
    if let s = it.session { o["session"] = s }
    if !it.history.isEmpty, it.logo == "buzz" {
      let f = DateFormatter(); f.dateFormat = "HH:mm"
      o["kind"] = "thread"
      o["body"] = ["k": "thread", "channel": it.context, "network": "Buzz",
                   "history": it.history.map { ["author": $0.author, "at": f.string(from: Date(timeIntervalSince1970: $0.at / 1000)), "text": $0.text, "mine": $0.mine] }]
    } else {
      o["body"] = ["k": "note", "text": it.answer ?? it.preview]
    }
    switch it.open {
    case .session(let id): o["open"] = ["to": "session", "id": id]
    case .mail(let box, let thread): o["open"] = ["to": "mail", "box": box, "thread": thread]
    case .buzz(let c, let ch, let root): o["open"] = root.map { ["to": "buzz", "c": c, "ch": ch, "root": $0] } ?? ["to": "buzz", "c": c, "ch": ch]
    case .none: break
    }
    return o
  }

  /// A changed session in its place (the list's order stays).
  func replace(_ s: Session) {
    if let i = sessions.firstIndex(where: { $0.id == s.id }) { sessions[i] = s } else { sessions.insert(s, at: 0) }
  }

  func upsert(_ s: Session) {
    if let l = Self.upserted(sessions, s) { sessions = l }
  }

  /// The list with `s` in front (the newest change first, as the server sorts), or nil when the list already holds
  /// exactly this session: the stream repeats a session that did not change, and every set renders every list.
  nonisolated static func upserted(_ list: [Session], _ s: Session) -> [Session]? {
    if let old = list.first(where: { $0.id == s.id }), old == s { return nil }
    var l = list
    l.removeAll { $0.id == s.id }
    l.insert(s, at: 0)
    return l
  }

  /// Stops a background worker (the "Server läuft" and "Wächter" badges): the web's route; the list follows on the live stream.
  func stopWorker(_ id: String, _ proc: String) async throws {
    try await API.post("/api/sessions/\(API.esc(id))/workers/\(API.esc(proc))/stop")
  }

  // Session actions (server/sessions/index.ts). The state comes back on the live stream.
  private func act(_ id: String, _ what: String, _ body: [String: any Sendable] = [:]) async throws {
    try await API.post("/api/sessions/\(API.esc(id))/\(what)", body)
  }
  /// `voice`: Alex spoke it (GPT Live): counts toward "Gespräch mit Jeff" (server/meetings/talk.ts).
  /// It shows in the session's chat from here on, wherever it was sent (Core/SentNow.swift); a slash command never
  /// does (its answer is a note). When sending fails it goes again and the caller puts the words back.
  func send(_ s: Session, _ text: String, files: [Upload] = [], voice: Bool = false, line: ChatLine? = nil) async throws {
    // Dictated counts as spoken too (Spoken, Core/Dictation.swift).
    let voice = voice || Spoken.most(of: text)
    let command = files.isEmpty && !s.isT3 && Slash.isCommand(text)
    let shown = command ? nil : sentNow(s, line ?? .pending(text, files))
    do {
      if files.isEmpty { let r = Store.sendRequest(s, text, voice: voice); try await API.post(r.path, r.body) }
      else { try await act(s.id, "send", ["text": text, "files": files.map(\.json), "voice": voice]) }
    } catch {
      if let shown { unsent(s.id, shown) }
      throw error
    }
  }
  /// A text message into a session (the phone, GPT Live and the watch): a slash command runs as a command (the
  /// server answers a note or starts a turn), also while a question waits; a waiting question is answered;
  /// anything else is the next message.
  nonisolated static func sendRequest(_ s: Session, _ text: String, voice: Bool) -> (path: String, body: [String: any Sendable]) {
    let base = "/api/sessions/\(API.esc(s.id))/"
    if !s.isT3 && Slash.isCommand(text) { return (base + "send", ["text": text]) }
    if s.state == .waiting && !s.isApproval && !s.isT3 { return (base + "answer", ["text": text, "voice": voice]) }
    return (base + "send", ["text": text, "voice": voice])
  }
  /// /btw (side, with the question) and /branch (a full copy) from a session's composer. The session itself
  /// gets nothing.
  func branch(_ s: Session, side: Bool, prompt: String?) async throws -> Session {
    var body: [String: any Sendable] = ["side": side]
    if let prompt, !prompt.isEmpty { body["prompt"] = prompt }
    let data = try await API.post("/api/sessions/\(API.esc(s.id))/branch", body)
    let n = try JSONDecoder().decode(Session.self, from: data)
    upsert(n)
    return n
  }
  func decide(_ s: Session, allow: Bool) async throws { try await act(s.id, "answer", ["choice": allow ? "once" : "deny"]) }
  func close(_ s: Session) async throws { try await act(s.id, "close") }
  /// "Wieder öffnen": a closed session is open again (the web's reopenSession).
  func reopen(_ s: Session) async throws { try await act(s.id, "reopen") }
  /// "Als Gespräch speichern" (true), never one (false); the list follows on the live stream.
  func setConversation(_ s: Session, _ on: Bool) async throws { try await act(s.id, "conversation", ["on": on]) }
  /// A meeting's promise ticked off (or open again), and a conversation put into another Bereich.
  func setPromiseDone(_ meeting: String, _ index: Int, _ done: Bool) async throws {
    try await API.post("/api/meetings/\(API.esc(meeting))/done", ["index": index, "done": done])
  }
  func setMeetingArea(_ meeting: String, _ area: String) async throws {
    try await API.post("/api/meetings/\(API.esc(meeting))/project", ["area": area, "project": NSNull()])
  }
  /// Alex opened it: a replied session is no longer "neu" on Home (only when it is new; best effort).
  func seen(_ s: Session) async { if HomeStatus.isNew(s) && !ReadHold.shared.blocked(s.id) { try? await act(s.id, "seen") } }
  /// Alex read the answer with this stateAt (Core/ReadState.swift); the server ignores it when a newer one came in.
  func read(_ s: Session, stateAt: Double) async { try? await act(s.id, "read", ["stateAt": stateAt]) }
  /// "Als ungelesen markieren": back in the Eingang and "neu"; an open session is not read again by this visit.
  func unread(_ s: Session) async throws {
    ReadHold.shared.unread(s.id)
    try await act(s.id, "unread")
  }
  func stop(_ s: Session) async throws { try await act(s.id, "stop") }
}
