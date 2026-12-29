// The running turn of a Hermes session: put a message into it, or stop it. Shared by the page (its own gateway line,
// lib/hermes.ts) and the server (sessions from the phone and from agents, the voice). Pure: the caller hands in its rpc.
//
// Hermes takes both only with the turn's current `execution_generation`: without it, or with an older one, it answers
// `stale_generation` and does nothing. So the session is read first (session.resume), and once more when the turn
// changed in between. A plain message (prompt.submit) to a working session waits behind the whole turn
// (`busy_input_mode: queue`): on 29 Dec up to 40 minutes.
import type { Rpc } from "./slash.ts";

/** `asking`: the turn waits for an answer or an approval. */
export type LiveTurn = { rt: string; running: boolean; gen: number | null; asking: boolean };
/** "steered": in the running turn (Jeff reads it after the current step). "idle": nothing took it, it may go as the next
 *  message. "unclear": it may have arrived, so it must not go again. */
export type Steered = { status: "steered" | "idle" | "unclear"; asking: boolean };

const READ_MS = 20_000;
const stale = (e: unknown) => /stale_generation/.test(String((e as Error)?.message ?? e));
/** The line broke or nobody answered in time (server/hermes/client.ts and the page's gateway): what was asked may have
 *  happened. Anything else is Hermes' own refusal, or was never sent. */
export const unsure = (e: unknown) => /disconnected|getrennt|timed? ?out|timeout|keine Antwort|antwortet nicht/i.test(String((e as Error)?.message ?? e));

export async function readTurn(rpc: Rpc, sid: string): Promise<LiveTurn> {
  const read = () => rpc("session.resume", { session_id: sid, omit_messages: true }, READ_MS);
  let r = await read();
  // Just sent, about to start: it has no turn yet.
  if (!r?.running && r?.pending?.length) await new Promise((go) => setTimeout(go, 400)), (r = await read());
  return { rt: String(r?.session_id ?? sid), running: !!r?.running, gen: typeof r?.execution_generation === "number" ? r.execution_generation : null, asking: !!(r?.prompts?.length || r?.open_requests?.length) };
}

/** `text` is made only when a turn runs. `first`: the turn as the caller knows it. `tries`: how often, when the turn
 *  changes in between. Throws when the session cannot be read: then nothing was sent. A message never answers an open
 *  question: Jeff reads it once that is answered. */
export async function steerTurn(rpc: Rpc, sid: string, text: () => string | Promise<string>, o: { first?: LiveTurn; tries?: number; extra?: Record<string, unknown>; seen?: (t: LiveTurn) => void } = {}): Promise<Steered> {
  let words: string | null = null;
  let asking = false;
  for (let i = 0; i < (o.tries ?? 2); i++) {
    const t = (i === 0 && o.first) || (await readTurn(rpc, sid));
    o.seen?.(t);
    asking = t.asking;
    if (!t.running || t.gen === null) break;
    words ??= await text();
    try {
      const r = await rpc("session.steer", { session_id: t.rt, text: words, execution_generation: t.gen, ...o.extra }, 30_000);
      // "queued" is Hermes' word for taken into the running turn. "rejected" can follow delivery, except with delivered: false.
      return { status: r?.status !== "rejected" ? "steered" : r.delivered === false ? "idle" : "unclear", asking };
    } catch (e) {
      if (unsure(e)) return { status: "unclear", asking };
      if (!stale(e)) break;
    }
  }
  return { status: "idle", asking };
}

/** Ends the running turn. "idle": nothing was running. Throws when Hermes did not take it. */
export async function stopTurn(rpc: Rpc, sid: string, seen?: (t: LiveTurn) => void): Promise<"stopped" | "idle"> {
  for (let i = 0; ; i++) {
    const t = await readTurn(rpc, sid);
    seen?.(t);
    if (!t.running) return "idle";
    try {
      await rpc("session.interrupt", { session_id: t.rt, execution_generation: t.gen }, READ_MS);
      return "stopped";
    } catch (e) {
      if (!stale(e)) throw e;
      if (i) throw new Error("Die Session hat gerade den nächsten Zug begonnen. Bitte nochmal stoppen.");
    }
  }
}
