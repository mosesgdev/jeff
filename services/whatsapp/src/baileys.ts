// The live backend: a WhatsApp linked device through Baileys 7 (same version line as legacy-app' apps/whatsapp).
//
// Rules this file keeps:
//  - markOnlineOnConnect is false and no presence is ever sent: the phone keeps showing notifications.
//  - Nothing marks a chat read on its own. Read receipts leave only through markRead(), i.e. an explicit POST /seen.
//  - The daemon never prints a QR: unpaired it reports needs_link and waits (--pair is the interactive path).
//  - The connection is rebuilt with a backoff; a removed linked device (logged out) stops and reports needs_link.
import { createReadStream, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import makeWASocket, { Browsers, BufferJSON, DisconnectReason, downloadMediaMessage, fetchLatestBaileysVersion, useMultiFileAuthState } from "@whiskeysockets/baileys";
import type { AnyMessageContent, ConnectionState, WAMessage, WAMessageKey, WASocket } from "@whiskeysockets/baileys";
import pino from "pino";
import qrcode from "qrcode-terminal";
import type { Config } from "./config.ts";
import { log } from "./config.ts";
import type { Store } from "./db.ts";
import { Ingestor } from "./ingest.ts";
import { ignoredChat, tsMs } from "./map.ts";
import type { NameBook } from "./names.ts";
import { isGroup, normJid } from "./names.ts";
import type { Backend, Member, MsgRef, SendReq, WaEvent, WaState } from "./types.ts";

interface Emitter {
  emit(ev: WaEvent): void;
}

export interface BaileysOpts {
  cfg: Config;
  store: Store;
  names: NameBook;
  hub: Emitter;
  /** --pair: interactive linking (QR, or a pairing code with a phone number). */
  pair?: { phone?: string };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class BaileysBackend implements Backend {
  readonly mode = "live" as const;
  cfg: Config;
  store: Store;
  names: NameBook;
  hub: Emitter;
  pairOpts: BaileysOpts["pair"];
  ingest: Ingestor;
  logger: ReturnType<typeof pino>;

  sock: WASocket | undefined;
  auth: Awaited<ReturnType<typeof useMultiFileAuthState>>["state"] | undefined;
  saveCreds: (() => Promise<void>) | undefined;
  version: [number, number, number] | undefined;
  cur: WaState = "starting";
  user: { id: string; name: string } | null = null;
  attempt = 0;
  stopped = false;
  codeRequested = false;
  reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  linkWatch: ReturnType<typeof setInterval> | undefined;
  lastGroupSync = 0;
  groupsAsked: Set<string> = new Set();
  /** Pair mode: resolves when the link is made and the first history sync has settled. */
  pairDone: ((ok: boolean) => void) | undefined;
  lastHistoryAt = 0;
  openedAt = 0;
  historyMessages = 0;

  constructor(o: BaileysOpts) {
    this.cfg = o.cfg;
    this.store = o.store;
    this.names = o.names;
    this.hub = o.hub;
    this.pairOpts = o.pair;
    this.logger = pino({ level: o.cfg.logLevel });
    this.ingest = new Ingestor(o.store, o.names, (ev) => this.hub.emit(ev), () => this.user?.id);
  }

  state(): WaState {
    return this.cur;
  }

  me(): { id: string; name: string } | null {
    return this.user;
  }

  private setState(s: WaState): void {
    if (this.cur === s) return;
    this.cur = s;
    this.hub.emit({ type: "state", state: s });
  }

  // ---- lifecycle

  async start(): Promise<void> {
    const { state, saveCreds } = await useMultiFileAuthState(this.cfg.authDir);
    this.auth = state;
    this.saveCreds = saveCreds;
    this.loadPairs();
    const me = state.creds.me;
    if (me?.id) this.learnMe(me.id, me.lid, me.name);

    if (me?.id && this.pairOpts) {
      log(`already linked as ${this.user?.id}. To link another account, move aside ${this.cfg.authDir} first.`);
      this.pairDone?.(true);
      return;
    }
    if (!me?.id && !this.pairOpts) {
      this.setState("needs_link");
      log(`not linked yet: run \`node index.ts --pair\` once (or copy a session into ${this.cfg.authDir}); waiting`);
      this.watchForLink();
      return;
    }
    const v = await fetchLatestBaileysVersion().catch(() => undefined);
    this.version = v?.version as [number, number, number] | undefined;
    this.connect();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    clearInterval(this.linkWatch);
    try {
      this.sock?.end(undefined);
    } catch {
      // already closed
    }
  }

  /** A daemon started before pairing: notice when the auth state appears (copied in, or --pair finished) and connect. */
  private watchForLink(): void {
    this.linkWatch = setInterval(async () => {
      try {
        const f = join(this.cfg.authDir, "creds.json");
        if (!existsSync(f) || !JSON.parse(readFileSync(f, "utf8")).me?.id) return;
        clearInterval(this.linkWatch);
        log("session found, connecting");
        await this.start();
      } catch {
        // half-written file: next tick
      }
    }, 10_000);
    this.linkWatch.unref();
  }

  /** Baileys keeps LID <-> phone pairs in the auth state (lid-mapping-<lid>_reverse.json holds the phone number). */
  private loadPairs(): void {
    try {
      for (const f of readdirSync(this.cfg.authDir)) {
        const lid = /^lid-mapping-(\d+)_reverse\.json$/.exec(f)?.[1];
        if (!lid) continue;
        const pn = JSON.parse(readFileSync(join(this.cfg.authDir, f), "utf8"));
        if (typeof pn === "string" && /^\d+$/.test(pn)) this.names.pair(`${lid}@lid`, `${pn}@s.whatsapp.net`);
      }
    } catch {
      // no auth dir content yet
    }
  }

  private learnMe(id: string, lid?: string | null, name?: string | null): void {
    const pn = normJid(id);
    this.names.pair(lid, pn);
    this.user = { id: pn, name: name?.trim() || this.user?.name || "Me" };
  }

  private connect(): void {
    if (this.stopped) return;
    const s = makeWASocket({
      auth: this.auth!,
      version: this.version,
      logger: this.logger,
      browser: Browsers.macOS("the predecessor"),
      markOnlineOnConnect: false, // stay "offline" so the phone keeps showing notifications
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
      // retries and poll/event decryption ask for messages we sent
      getMessage: async (key) => {
        const raw = this.store.getRaw(this.names.canon(key.remoteJid), key.id ?? "") ?? this.store.getRawById(key.id ?? "");
        return raw ? (JSON.parse(raw, BufferJSON.reviver) as WAMessage).message ?? undefined : undefined;
      },
    });
    this.sock = s;
    this.setState("starting");
    s.ev.on("creds.update", () => void this.saveCreds?.());
    s.ev.on("connection.update", (u) => void this.onConnection(s, u));

    s.ev.on("chats.upsert", (c) => this.guard(() => this.ingest.chats(c, false)));
    s.ev.on("chats.update", (c) => this.guard(() => this.ingest.chats(c, false)));
    s.ev.on("contacts.upsert", (c) => this.guard(() => this.ingest.contacts(c)));
    s.ev.on("contacts.update", (c) => this.guard(() => this.ingest.contacts(c)));
    s.ev.on("groups.upsert", (g) => this.guard(() => this.ingest.groups(g)));
    s.ev.on("groups.update", (g) => this.guard(() => this.ingest.groups(g)));
    s.ev.on("lid-mapping.update", (m) => this.guard(() => this.names.pair(m.lid, m.pn)));

    s.ev.on("messaging-history.set", (h) =>
      this.guard(() => {
        this.lastHistoryAt = Date.now();
        for (const m of h.lidPnMappings ?? []) this.names.pair(m.lid, m.pn);
        this.ingest.contacts(h.contacts);
        this.ingest.chats(h.chats, true);
        // ON_DEMAND (type 6 = asked for older messages of one chat) would count in full; the first sync reaches back WA_HISTORY_DAYS
        const minTs = Date.now() - this.cfg.historyDays * 86_400_000;
        this.ingest.ingest(h.messages, { minTs });
        this.historyMessages += h.messages.length;
        this.loadPairs();
        log(`history sync (type ${h.syncType ?? "?"}): ${h.messages.length} messages, ${h.chats.length} chats`);
      }),
    );

    s.ev.on("messages.upsert", ({ messages, type }) => void this.onMessages(s, messages, type === "notify"));
    s.ev.on("messages.update", (u) => this.guard(() => this.ingest.updates(u)));
    s.ev.on("messages.reaction", (r) => this.guard(() => this.ingest.reactions(r as never)));
  }

  private guard(fn: () => void): void {
    try {
      fn();
    } catch (e) {
      log(`ingest failed: ${(e as Error)?.stack ?? e}`);
    }
  }

  private async onMessages(s: WASocket, messages: WAMessage[], live: boolean): Promise<void> {
    // name groups we have not seen yet before their first message is shown
    for (const jid of new Set(messages.map((m) => m.key.remoteJid))) {
      if (!jid || ignoredChat(jid) || !isGroup(jid) || this.names.hasSubject(jid) || this.groupsAsked.has(jid)) continue;
      this.groupsAsked.add(jid);
      await s.groupMetadata(jid).then((g) => this.ingest.groups([g])).catch(() => {});
    }
    this.guard(() => this.ingest.ingest(messages, { live }));
  }

  private async onConnection(s: WASocket, u: Partial<ConnectionState>): Promise<void> {
    if (s !== this.sock) return;
    if (u.qr && this.pairOpts) {
      if (this.pairOpts.phone) {
        if (!this.codeRequested) {
          this.codeRequested = true;
          const code = await s.requestPairingCode(this.pairOpts.phone.replace(/\D/g, ""));
          console.log(`\nWhatsApp -> Linked devices -> Link a device -> Link with phone number instead, then enter:\n\n    ${code}\n`);
        }
      } else {
        qrcode.generate(u.qr, { small: true });
        console.log("WhatsApp -> Linked devices -> Link a device, scan this code (it renews about every 20 s).");
      }
    }
    if (u.connection === "open") {
      this.attempt = 0;
      this.openedAt = Date.now();
      this.lastHistoryAt = 0;
      if (s.user?.id) this.learnMe(s.user.id, (s.user as { lid?: string }).lid, s.user.name);
      log(`connected as ${this.user?.id}`);
      this.setState("ready");
      if (this.pairOpts) this.settlePair();
      else void this.syncGroups(false);
    }
    if (u.connection === "close") {
      if (this.stopped) return;
      this.setState("disconnected");
      const code = (u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        this.setState("needs_link");
        this.user = null;
        log("logged out: the linked device was removed on the phone. Move aside the auth/ directory and run --pair again.");
        this.pairDone?.(false);
        return;
      }
      if (this.pairOpts && this.attempt >= 3 && !this.user) {
        log("pairing did not complete");
        this.pairDone?.(false);
        return;
      }
      // 515 = restart required (right after scanning): reconnect at once; 440 = the same session opened elsewhere
      const delay = code === DisconnectReason.restartRequired ? 0 : code === DisconnectReason.connectionReplaced ? 30_000 : Math.min(60_000, 2000 * 2 ** this.attempt);
      if (code !== DisconnectReason.restartRequired) this.attempt++;
      log(`connection closed (${code ?? "?"}), reconnecting in ${delay / 1000}s`);
      // 405 = WhatsApp rejects the client version (fetched once at start); fetch the current one before retrying
      const refresh = code === 405 ? fetchLatestBaileysVersion().then((v) => { if (v?.version) this.version = v.version as [number, number, number]; }).catch(() => undefined) : Promise.resolve();
      this.reconnectTimer = setTimeout(() => void refresh.then(() => { if (!this.stopped) this.connect(); }), delay);
    }
  }

  /** Group subjects and participants in one request (names for every group, @-picker data). */
  private async syncGroups(force: boolean): Promise<void> {
    if (!this.sock || this.cur !== "ready") return;
    if (Date.now() - this.lastGroupSync < (force ? 30_000 : 10 * 60_000)) return;
    this.lastGroupSync = Date.now();
    const all = await this.sock.groupFetchAllParticipating().catch((e: Error) => (log(`group sync failed: ${e.message}`), undefined));
    if (all) this.guard(() => this.ingest.groups(Object.values(all)));
  }

  // ---- pairing

  /** Pair mode: resolves true once linked and the first history sync has gone quiet (20 s without news, 3 min at most). */
  runPairing(): Promise<boolean> {
    return new Promise((resolve) => {
      this.pairDone = resolve;
      void this.start().catch((e) => (log(`pairing failed: ${e.message}`), resolve(false)));
    });
  }

  private settlePair(): void {
    log("linked. Waiting for the first history sync (up to 3 minutes) so the chat list is filled ...");
    const t = setInterval(() => {
      const quiet = Date.now() - Math.max(this.openedAt, this.lastHistoryAt) > 20_000;
      const late = Date.now() - this.openedAt > 180_000;
      if (quiet || late) {
        clearInterval(t);
        log(`done: ${this.historyMessages} messages ingested. Start the service now (it must not run while pairing).`);
        void this.stop().then(() => this.pairDone?.(true));
      }
    }, 2000);
  }

  // ---- actions

  private need(): WASocket {
    if (!this.sock || this.cur !== "ready") throw new Error("WhatsApp is not connected");
    return this.sock;
  }

  private key(m: MsgRef): WAMessageKey {
    return { remoteJid: m.chat, id: m.id, fromMe: m.fromMe, ...(m.participant ? { participant: m.participant } : {}) };
  }

  /** The message a quote needs: the stored raw message when we have it, else its text. */
  private quotedMessage(q: NonNullable<SendReq["quoted"]>): WAMessage {
    const raw = this.store.getRaw(q.ref.chat, q.ref.id);
    const stored = raw ? (JSON.parse(raw, BufferJSON.reviver) as WAMessage) : undefined;
    return stored ?? ({ key: this.key(q.ref), message: { conversation: q.body } } as WAMessage);
  }

  async send(req: SendReq): Promise<{ id: string; at: number }> {
    const sock = this.need();
    const mentions = req.mentions;
    let content: AnyMessageContent;
    const m = req.media;
    if (m) {
      const src = m.data ?? { stream: createReadStream(m.path!) };
      const caption = req.text || undefined;
      if (m.mimetype.startsWith("image/") && !m.asDocument) content = { image: src, caption, mimetype: m.mimetype, mentions };
      else if (m.mimetype.startsWith("video/") && !m.asDocument) content = { video: src, caption, mimetype: m.mimetype, mentions };
      else if (m.mimetype.startsWith("audio/") && !m.asDocument) {
        const voice = /ogg|opus/.test(m.mimetype);
        content = { audio: src, mimetype: voice ? "audio/ogg; codecs=opus" : m.mimetype, ptt: voice };
      } else content = { document: src, mimetype: m.mimetype, fileName: m.filename ?? "file", caption, mentions };
    } else content = { text: req.text, mentions };
    const sent = await sock.sendMessage(req.chat, content, req.quoted ? { quoted: this.quotedMessage(req.quoted) } : undefined);
    if (!sent?.key.id) throw new Error("WhatsApp returned no message id");
    // the own-message echo from WhatsApp is deduplicated by key
    this.ingest.ingest([sent], { live: true });
    return { id: sent.key.id, at: tsMs(sent) };
  }

  async react(m: MsgRef, emoji: string): Promise<void> {
    await this.need().sendMessage(m.chat, { react: { text: emoji, key: this.key(m) } });
  }

  async edit(m: MsgRef, text: string): Promise<void> {
    await this.need().sendMessage(m.chat, { text, edit: this.key(m) });
  }

  async revoke(m: MsgRef): Promise<void> {
    await this.need().sendMessage(m.chat, { delete: this.key(m) });
  }

  private last(chat: string, ref?: MsgRef | null) {
    const row = ref ? this.store.message(chat, ref.id) : this.store.lastMessage(chat);
    if (!row) return undefined;
    return { key: this.key({ chat, id: row.id, fromMe: !!row.from_me, participant: row.sender_raw }), messageTimestamp: Math.floor(row.at / 1000) };
  }

  async markRead(chat: string, incoming: MsgRef[]): Promise<void> {
    const sock = this.need();
    if (incoming.length) await sock.readMessages(incoming.map((m) => this.key(m)));
    const last = this.last(chat);
    if (last) await sock.chatModify({ markRead: true, lastMessages: [last] }, chat);
  }

  async markUnread(chat: string, ref: MsgRef | null): Promise<void> {
    const last = this.last(chat, ref);
    if (!last) throw new Error("this chat has no messages to mark unread");
    await this.need().chatModify({ markRead: false, lastMessages: [last] }, chat);
  }

  async members(chat: string): Promise<Member[]> {
    const meta = await this.need().groupMetadata(chat);
    this.guard(() => this.ingest.groups([meta]));
    return meta.participants.map((p) => {
      const x = p as { id: string; phoneNumber?: string; admin?: string | null };
      const id = this.names.canon(x.phoneNumber ?? x.id);
      return { id, name: this.names.name(id), phone: this.names.phone(id) ?? null, admin: x.admin === "admin" || x.admin === "superadmin" };
    });
  }

  async avatarUrl(jid: string): Promise<string | undefined> {
    return await this.need().profilePictureUrl(jid, "preview");
  }

  async downloadMedia(m: MsgRef): Promise<Uint8Array> {
    const sock = this.need();
    const raw = this.store.getRaw(m.chat, m.id);
    if (!raw) throw new Error("no media keys for this message");
    const msg = JSON.parse(raw, BufferJSON.reviver) as WAMessage;
    const download = downloadMediaMessage(msg, "buffer", {}, { logger: this.logger, reuploadRequest: (x) => sock.updateMediaMessage(x) });
    const timeout = sleep(120_000).then(() => Promise.reject(new Error("timed out")));
    return new Uint8Array((await Promise.race([download, timeout])) as Buffer);
  }

  async refresh(): Promise<void> {
    await this.syncGroups(true);
  }
}

/** `node index.ts --pair [--phone 43660…]` */
export async function runPair(o: { cfg: Config; store: Store; names: NameBook; phone?: string }): Promise<boolean> {
  const b = new BaileysBackend({ cfg: o.cfg, store: o.store, names: o.names, hub: { emit() {} }, pair: { phone: o.phone } });
  return await b.runPairing();
}
