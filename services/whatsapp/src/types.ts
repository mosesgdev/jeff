// Shapes shared by the HTTP layer, the service and the two backends (Baileys / fake). Type-only module.

/** What the web app's WabState understands (web/src/wab.ts). */
export type WaState = "ready" | "starting" | "needs_link" | "disconnected" | "down";

// ---- wire shapes (web/src/wab.ts)

export interface WabLast {
  body: string;
  fromMe: boolean;
  type: string;
  author: string | null;
}

export interface WabChat {
  id: string;
  name: string;
  group: boolean;
  pinned: boolean;
  archived?: boolean;
  muted?: boolean;
  unread: number;
  markedUnread?: boolean;
  at: number;
  last: WabLast | null;
  contactOnly?: boolean;
}

export interface WabReaction {
  emoji: string;
  n: number;
  mine: boolean;
  who: string[];
}

export interface WabMsg {
  id: string;
  at: number;
  fromMe: boolean;
  type: string;
  body: string;
  hasMedia: boolean;
  filename: string | null;
  author: string | null;
  authorId: string | null;
  quoted: { body: string; author: string } | null;
  ack?: number;
  pending?: boolean;
  reactions?: WabReaction[];
}

/** One line of the SSE stream; web/src/wab.ts looks at `type`, `id`, `chat` and `state`. */
export type WaEvent =
  | { type: "state"; state: WaState }
  | { type: "chat"; id: string; msg?: string }
  | { type: "ack"; chat: string; id: string; ack: number };

// ---- backend contract

/** Names one message: enough for a reaction, edit, delete or quote. */
export interface MsgRef {
  chat: string;
  id: string;
  fromMe: boolean;
  /** Author jid as WhatsApp keyed it (the group participant), if any. */
  participant: string | null;
}

export interface SendMedia {
  mimetype: string;
  filename?: string;
  asDocument?: boolean;
  /** Inline bytes (small files) ... */
  data?: Buffer;
  /** ... or a file on disk (an /upload token's file, up to 2 GB). */
  path?: string;
}

export interface SendReq {
  chat: string;
  text: string;
  /** The quoted message (already loaded from the store). */
  quoted?: { ref: MsgRef; body: string };
  mentions?: string[];
  media?: SendMedia;
}

export interface Member {
  id: string;
  name: string;
  phone: string | null;
  admin: boolean;
}

export interface Backend {
  readonly mode: "live" | "fake";
  state(): WaState;
  me(): { id: string; name: string } | null;
  /** Connects (live) or seeds sample data (fake). Resolves once started, not once connected. */
  start(): Promise<void>;
  stop(): Promise<void>;
  send(req: SendReq): Promise<{ id: string; at: number }>;
  react(m: MsgRef, emoji: string): Promise<void>;
  edit(m: MsgRef, text: string): Promise<void>;
  revoke(m: MsgRef): Promise<void>;
  /** Sends read receipts for the given incoming messages and clears the chat's unread state on the phone. */
  markRead(chat: string, incoming: MsgRef[]): Promise<void>;
  markUnread(chat: string, last: MsgRef | null): Promise<void>;
  members(chat: string): Promise<Member[]>;
  /** The picture's URL (https or data:), undefined when there is none. */
  avatarUrl(jid: string): Promise<string | undefined>;
  /** Decrypted bytes of a media message. */
  downloadMedia(m: MsgRef): Promise<Uint8Array>;
  /** `?fresh=1`: re-read group names/participants from WhatsApp. */
  refresh(): Promise<void>;
}

export class HttpError extends Error {
  status: number;
  extra: Record<string, unknown>;
  constructor(status: number, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}
