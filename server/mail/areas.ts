// Which Bereich a mail belongs to: decided by who wrote it, never by the mailbox it arrived in.
// Two sources, in this order:
//  1. Alex's own assignments from the page (table sender_area): an exact address, else its domain,
//  2. the config's areas[].mail domains or addresses.
// A thread takes the Bereich of its newest outside writer that matches; a forward keeps its sender's.
import { config } from "../core/config.ts";
import { mailDb } from "./db.ts";

/** Domains shared by many people: assigning one sender there means the address, not the domain. */
const SHARED = /^(gmail|googlemail|gmx|web|outlook|hotmail|live|icloud|me|mac|yahoo|aon|a1|chello|t-online|freenet|proton|protonmail|posteo|mailbox|kabsi|liwest|icloud)\.[a-z.]+$|^pm\.me$/i;

export const isShared = (domain: string) => SHARED.test(domain);

/** The key an assignment is stored under: the domain for a company, the address for free mail. */
export const senderKey = (addr: string) => {
  const a = addr.trim().toLowerCase();
  const domain = a.split("@")[1] ?? "";
  return domain && !isShared(domain) ? domain : a;
};

export function setSenderArea(addr: string, area: string | null) {
  const key = senderKey(addr);
  if (!key) return null;
  if (area) mailDb().prepare("insert into sender_area(key,area,at) values(?,?,?) on conflict(key) do update set area=excluded.area, at=excluded.at").run(key, area, new Date().toISOString());
  else mailDb().prepare("delete from sender_area where key=?").run(key);
  return key;
}

function rules() {
  const own = mailDb().prepare("select key, area from sender_area").all() as { key: string; area: string }[];
  const conf = config().areas.flatMap((a) => (a.mail ?? []).map((m) => ({ key: m.toLowerCase().replace(/^@/, ""), area: a.id })));
  return { own: new Map(own.map((r) => [r.key, r.area])), conf };
}

export function areaOfAddr(addr: string, r = rules()): string | null {
  const a = (addr ?? "").trim().toLowerCase();
  if (!a) return null;
  const domain = a.split("@")[1] ?? "";
  const own = r.own.get(a) ?? (domain ? r.own.get(domain) : undefined);
  if (own) return own;
  if (domain) for (const [k, v] of r.own) if (!k.includes("@") && domain.endsWith("." + k)) return v;
  const hit = r.conf.find((x) => (x.key.includes("@") ? a === x.key : domain === x.key || domain.endsWith("." + x.key)));
  return hit?.area ?? null;
}

export function areaOf(box: string, thread: string, lastAddr: string, r = rules()): string | null {
  const senders = (mailDb().prepare("select from_addr from message where box=? and thread=? and is_me=0 order by at desc").all(box, thread) as { from_addr: string }[]).map((x) => x.from_addr);
  for (const addr of [lastAddr, ...senders]) {
    const hit = areaOfAddr(addr, r);
    if (hit) return hit;
  }
  return null;
}

export function withArea<T extends { box: string; id: string; last_addr: string }>(rows: T[]) {
  const r = rules();
  return rows.map((x) => ({ ...x, area: areaOf(x.box, x.id, x.last_addr, r) }));
}
