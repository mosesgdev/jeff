// Reminders on single messages (Buzz and WhatsApp): "Erinnern" on a message sets a time; when it falls
// due, the message comes back into the Eingang until Alex opens it or marks it done. Stored in
// data/reminders.json. The page reads the whole list and decides what is due by the clock; the server
// tells it when the list changed (reminders.changed) and once more when a reminder falls due.
import { route, need, HttpError } from "../core/http.ts";
import { publish } from "../core/live.ts";
import { JsonFile } from "../core/state.ts";

/** `place` is where the message lives: Buzz `{c, ch, root?}` or a WhatsApp chat id. */
export type Reminder = {
  id: string;
  source: "buzz" | "wa";
  msg: string;
  c?: string;
  ch: string;
  root?: string;
  /** Unix ms. */
  due: number;
  /** Channel or chat name, the sender, the first words of the message. */
  where: string;
  who: string;
  text: string;
  set: number;
};

const file = new JsonFile<{ list: Reminder[] }>("reminders.json", { list: [] });
const changed = () => publish({ t: "reminders.changed", list: file.value.list });

// A wake-up for the next reminder to fall due, so an open page moves it into the Eingang on time.
let timer: ReturnType<typeof setTimeout> | null = null;
function arm() {
  if (timer) clearTimeout(timer);
  const next = file.value.list.map((r) => r.due).filter((d) => d > Date.now()).sort((a, b) => a - b)[0];
  if (next) timer = setTimeout(() => (changed(), arm()), Math.min(next - Date.now() + 500, 2 ** 31 - 1));
  timer?.unref();
}

const clip = (v: unknown, n: number) => String(v ?? "").slice(0, n);

export const reminderList = () => file.value.list;

/** Set (due in ms) or clear (due null) the reminder on one message. The app's "Erinnern" and the agent
 *  tool jeff_reminder_set both go through here. */
export function setReminder(b: any) {
  const source = b?.source === "buzz" || b?.source === "wa" ? b.source : null;
  if (!source) throw new HttpError(400, "source must be buzz or wa");
  const msg = need(b.msg, "msg");
  const id = `${source}:${msg}`;
  const rest = file.value.list.filter((r) => r.id !== id);
  const due = b.due === null ? null : Number(b.due);
  if (due !== null && !(due > 0)) throw new HttpError(400, "due must be a time in ms");
  file.update((v) => (v.list = due === null ? rest : [...rest, { id, source, msg, c: source === "buzz" ? need(b.c, "c") : undefined, ch: need(b.ch, "ch"), root: typeof b.root === "string" ? b.root : undefined, due, where: clip(b.where, 80), who: clip(b.who, 80), text: clip(b.text, 300), set: Date.now() }]));
  changed();
  arm();
  return { ok: true, id, due };
}

export function reminderRoutes() {
  arm();
  route("GET", "/api/reminders", () => reminderList());
  /** Set (due in ms) or clear (due null) the reminder on one message. */
  route("POST", "/api/reminders", async (req) => setReminder(await req.body()));
  route("POST", "/api/reminders/:id/done", (req) => {
    file.update((v) => (v.list = v.list.filter((r) => r.id !== req.params.id)));
    changed();
    arm();
    return { ok: true };
  });
}
