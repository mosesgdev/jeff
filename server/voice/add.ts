// Alex speaks on while Jeff works on his last hand-off (callTurn.ts): his words go into the running turn
// (session.steer: Jeff reads them after the current step) instead of behind it. Hermes' own rule for a message to a
// busy session is "queue": on 29 Dec the second half of a sentence waited 99 s that way. For the iPhone and the watch;
// the page steers over its own connection (web/src/lib/hermes.ts submit).
import { gatewayClient } from "../hermes/client.ts";
import { MORE_HINT } from "../../web/src/lib/callTurn.ts";
import { fileRef } from "../../web/src/lib/fileref.ts";
import { CONTEXT_MARK } from "../../web/src/lib/voiceOrigin.ts";

type Rpc = Pick<ReturnType<typeof gatewayClient>, "rpc">;
export type Added = "steered" | "idle" | "unclear";

/** "steered": in the running turn. "idle": nothing took it, so it goes as the next message. "unclear": it may have
 *  arrived, so it must not go again. */
export async function addToTurn(native: string, profile: string | undefined, text: string, file?: { name: string; path: string; size?: number } | null, gw: Rpc = gatewayClient(profile || undefined)): Promise<Added> {
  const r = await gw.rpc<any>("session.resume", { session_id: native }).catch(() => null);
  if (!r?.running || typeof r.execution_generation !== "number" || r.prompts?.length) return "idle";
  const words = `${file ? `${text}\n\n${fileRef(file)}` : text}${CONTEXT_MARK}${MORE_HINT}`;
  try {
    const s = await gw.rpc<any>("session.steer", { session_id: String(r.session_id ?? native), text: words, execution_generation: r.execution_generation }, 30_000);
    return s?.status !== "rejected" ? "steered" : s.delivered === false ? "idle" : "unclear";
  } catch (e) {
    // The gateway's own refusal (the turn moved on) took nothing; a line that broke or a timeout may have.
    return /disconnected|timed? ?out|timeout|antwortet nicht/i.test(String((e as Error).message ?? e)) ? "unclear" : "idle";
  }
}
