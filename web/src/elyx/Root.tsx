// Elyx render root (package.json "elyx.root"): wraps every render of a Jeff component on the Elyx canvas, like a
// Storybook decorator. Not part of the app: nothing in the app imports this folder, so Vite never builds it.
// - the app's real stylesheets, in the order web/src/ui/index.tsx loads them
// - the .rd root the styles are scoped to, dark through .rd-dark (as the app's own dark places)
// - fetch answered from fixture.json: anonymized data recorded from mini1 (scripts/elyx/fixture.ts), so hooks
//   such as useMeetings or useAreaContext show real rows without a server
import type { ReactNode } from "react";
import { _setDeFormat } from "../lib/dates.ts";
import "../ui/tokens.css";
import "../ui/components.css";
import "../ui/shell.css";
import "../ui/bauteile.css";
import "../ui/eingang/eingang.css";
import "../ui/fokus/fokus.css";
import "../ui/composer.css";
import "../ui/views/views.css";
import "../ui/comms/comms.css";
import "../ui/comms/buzz.css";
import "../ui/scroll.css";
import "../ui/views/chat/chat.css";
import "./longhand.css";
import fixture from "./fixture.json";

const api = fixture.api as Record<string, unknown>;
const g = globalThis as unknown as { fetch?: unknown; __jeffElyx?: boolean };
if (!g.__jeffElyx) {
  g.__jeffElyx = true;
  g.fetch = async (input: unknown) => {
    const u = new URL(String(input), "http://jeff.local");
    const body = api[u.pathname + u.search] ?? api[u.pathname];
    return {
      ok: body !== undefined,
      status: body === undefined ? 404 : 200,
      json: async () => body ?? {},
      text: async () => JSON.stringify(body ?? {}),
    };
  };
  // Hermes' gateway (JSON-RPC over a WebSocket, lib/hermes.ts): answers recorded per method and session.
  const rpc = (fixture as unknown as { rpc: Record<string, unknown> }).rpc ?? {};
  class Gateway {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    onopen: (() => void) | null = null;
    onmessage: ((m: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    readyState = 1;
    constructor() {
      queueMicrotask(() => this.onopen?.());
    }
    send(raw: string) {
      const f = JSON.parse(raw);
      if (f.id == null) return;
      const r = rpc[`${f.method}|${f.params?.session_id ?? f.params?.id ?? ""}`];
      const reply = r === undefined ? { jsonrpc: "2.0", id: f.id, error: { code: -1, message: "nicht aufgezeichnet" } } : { jsonrpc: "2.0", id: f.id, result: r };
      queueMicrotask(() => this.onmessage?.({ data: JSON.stringify(reply) }));
    }
    close() {}
  }
  (globalThis as unknown as { WebSocket: unknown }).WebSocket = Gateway;
  // The app's clock ("4 Min", "gestern", "Heute") is the moment the data was recorded, and dates read as in
  // Alex's app: German, Europe/Berlin. Elyx itself renders English in UTC with its clock on 1 Jan 2026.
  // The runtime's Date constructor cannot be replaced, so its methods are patched in place.
  const now = fixture.time;
  Date.now = () => now;
  const RealDate = Date;
  const P = Date.prototype;
  const utc = { y: P.getUTCFullYear, mo: P.getUTCMonth, d: P.getUTCDate, wd: P.getUTCDay, h: P.getUTCHours, mi: P.getUTCMinutes };
  const lastSun = (y: number, m: number) => {
    const t = new Date(Date.UTC(y, m + 1, 0, 1));
    return t.getTime() - utc.wd.call(t) * 864e5;
  };
  /** Berlin wall time as a Date whose UTC fields read it: +1, +2 from the last Sunday of March to that of October. */
  const berlin = (d: Date) => {
    const y = utc.y.call(d);
    const off = d.getTime() >= lastSun(y, 2) && d.getTime() < lastSun(y, 9) ? 2 : 1;
    return new Date(d.getTime() + off * 36e5);
  };
  const DAY = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
  const p2 = (n: number) => String(n).padStart(2, "0");
  type Opt = Intl.DateTimeFormatOptions;
  const date = (d: Date, o: Opt = {}) => {
    const b = berlin(d);
    const parts: string[] = [];
    if (o.weekday) parts.push(DAY[utc.wd.call(b)] + (o.day ? "." : ""));
    if (o.day || o.month || (!o.weekday && !o.hour)) {
      const day = utc.d.call(b);
      const mon = utc.mo.call(b) + 1;
      const dm = `${o.day === "2-digit" ? p2(day) : day}.${o.month === "2-digit" ? p2(mon) : mon}.`;
      parts.push(o.year || (!o.weekday && !o.day && !o.month) ? dm + utc.y.call(b) : dm);
    }
    return parts.join(", ");
  };
  const time = (d: Date) => {
    const b = berlin(d);
    return `${p2(utc.h.call(b))}:${p2(utc.mi.call(b))}`;
  };
  P.toLocaleDateString = function (this: Date, _l?: unknown, o?: Opt) {
    return date(this, o);
  };
  P.toLocaleTimeString = function (this: Date) {
    return time(this);
  };
  P.toLocaleString = function (this: Date, _l?: unknown, o?: Opt) {
    return o?.hour && !o.day && !o.weekday ? time(this) : `${date(this, o)} ${time(this)}`;
  };
  // The app's shared formatter (lib/dates.ts deFormat): time only, date only, or both, like the three above.
  _setDeFormat((d, o) => (o.hour && !o.day && !o.weekday && !o.month ? time(d) : o.hour ? `${date(d, o)} ${time(d)}` : date(d, o)));
  // local getters as in Berlin, so "today" and "tomorrow" split at Alex's midnight
  P.getFullYear = function (this: Date) {
    return utc.y.call(berlin(this));
  };
  P.getMonth = function (this: Date) {
    return utc.mo.call(berlin(this));
  };
  P.getDate = function (this: Date) {
    return utc.d.call(berlin(this));
  };
  P.getDay = function (this: Date) {
    return utc.wd.call(berlin(this));
  };
  P.getHours = function (this: Date) {
    return utc.h.call(berlin(this));
  };
  P.getMinutes = function (this: Date) {
    return utc.mi.call(berlin(this));
  };
  // setHours as on a Berlin wall clock (the day boundaries of "Heute", "Morgen")
  const offOf = (d: Date) => berlin(d).getTime() - d.getTime();
  const setUTCHours = P.setUTCHours;
  P.setHours = function (this: Date, h: number, m?: number, s?: number, ms?: number) {
    const off = offOf(this);
    const b = new RealDate(this.getTime() + off);
    const args = [h, m ?? utc.mi.call(b), s ?? b.getUTCSeconds(), ms ?? b.getUTCMilliseconds()] as [number, number, number, number];
    setUTCHours.apply(b, args);
    return this.setTime(b.getTime() - off);
  };
  // "now" without arguments is the moment the data was recorded: `new Date()` too, not only Date.now()
  const JeffDate = function (this: unknown, ...a: unknown[]) {
    if (!new.target) return new RealDate(now).toString();
    return a.length ? new (RealDate as unknown as new (...x: unknown[]) => Date)(...a) : new RealDate(now);
  } as unknown as DateConstructor;
  Object.setPrototypeOf(JeffDate, RealDate);
  (JeffDate as unknown as { prototype: Date }).prototype = P;
  JeffDate.now = () => now;
  (globalThis as unknown as { Date: DateConstructor }).Date = JeffDate;
  // Intl.DateTimeFormat (module-level formatters such as Bereich.tsx's) in German, Europe/Vienna, like the app on the Mac
  const MON = ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sept.", "Okt.", "Nov.", "Dez."];
  class JeffFormat {
    o: Intl.DateTimeFormatOptions;
    constructor(_l?: unknown, o: Intl.DateTimeFormatOptions = {}) {
      this.o = o;
    }
    format(v?: Date | number) {
      const d = v === undefined ? new RealDate(now) : new RealDate(typeof v === "number" ? v : v.getTime());
      const o = this.o;
      const b = berlin(d);
      const bits: string[] = [];
      if (o.weekday) bits.push(DAY[utc.wd.call(b)] + ".");
      if (o.day || o.month || o.year) {
        const day = o.day ? `${o.day === "2-digit" ? p2(utc.d.call(b)) : utc.d.call(b)}.` : "";
        const mon = o.month === "short" || o.month === "long" ? ` ${MON[utc.mo.call(b)]}` : o.month ? `${o.month === "2-digit" ? p2(utc.mo.call(b) + 1) : utc.mo.call(b) + 1}.` : "";
        bits.push(`${day}${mon}${o.year ? (o.month === "short" || o.month === "long" ? " " : "") + utc.y.call(b) : ""}`.trim());
      }
      const dateText = bits.join(", ");
      const timeText = o.hour ? time(d) : "";
      return [dateText, timeText].filter(Boolean).join(", ");
    }
    formatToParts(v?: Date | number) {
      return [{ type: "literal", value: this.format(v) }];
    }
    resolvedOptions() {
      return { locale: "de-DE", timeZone: "Europe/Vienna", ...this.o };
    }
  }
  (Intl as unknown as { DateTimeFormat: unknown }).DateTimeFormat = JeffFormat;
}

export function Root({ children, colorScheme }: { children: ReactNode; colorScheme?: "light" | "dark" }) {
  const dark = colorScheme === "dark";
  return (
    <div className="rd rd-root" style={{ display: "block", padding: 0, minHeight: "100%", background: "transparent" }}>
      <div className={dark ? "rd-dark" : undefined} style={{ color: "var(--ink)", colorScheme: dark ? "dark" : "light" }}>
        {children}
      </div>
    </div>
  );
}
