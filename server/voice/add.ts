// Alex speaks on while Jeff works on his last hand-off (callTurn.ts): his words go into the running turn
// (session.steer: Jeff reads them after the current step) instead of behind it. Hermes' own rule for a message to a
// busy session is "queue": on 29 Dec the second half of a sentence waited 99 s that way. For the iPhone and the watch;
// the page steers over its own connection (web/src/lib/hermes.ts submit).
import { keepUpload } from "../hermes/media.ts";
import type { Upload } from "../sessions/types.ts";
import { gatewayClient } from "../hermes/client.ts";
import { MORE_HINT } from "../../web/src/lib/callTurn.ts";
import { fileRef } from "../../web/src/lib/fileref.ts";
import { readTurn, steerTurn, type Steered } from "../../web/src/lib/liveTurn.ts";
import { CONTEXT_MARK } from "../../web/src/lib/voiceOrigin.ts";

type Rpc = Pick<ReturnType<typeof gatewayClient>, "rpc">;
export type Added = Steered["status"];

/** "steered": in the running turn. "idle": nothing took it, so it goes as the next message. "unclear": it may have
 *  arrived, so it must not go again. */
export async function addToTurn(native: string, profile: string | undefined, text: string, still?: Upload | null, gw: Rpc = gatewayClient(profile || undefined), keep = keepUpload): Promise<Added> {
  const rpc: Rpc["rpc"] = (m, p, t) => gw.rpc(m, p, t);
  const turn = await readTurn(rpc, native).catch(() => null);
  if (!turn || turn.asking) return "idle";
  const words = async () => {
    const file = still ? await keep(still).catch(() => null) : null;
    return `${file ? `${text}\n\n${fileRef(file)}` : text}${CONTEXT_MARK}${MORE_HINT}`;
  };
  return (await steerTurn(rpc, native, words, { first: turn, tries: 1 })).status;
}
