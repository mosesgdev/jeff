// The model a T3 thread starts with (scripts/t3-agent.ts). T3 refuses a model its provider does not advertise
// ("Model claude-opus-5-6 is not advertised by provider claude-team-immo. Advertised models: claude-opus-5-5, …"):
// then the start is tried once more with the newest Opus of that same list, and the result names the model used.
// Pure, tested in model.test.ts.

/** The models T3 names in a "not advertised" refusal, in its order; null when the error is something else. */
export function advertised(error: string): string[] | null {
  if (!/is not advertised by provider/i.test(error)) return null;
  const m = error.match(/Advertised models:\s*([^;\n]*)/i);
  if (!m) return [];
  return m[1]
    .replace(/\s+and\s+\d+\s+more\b.*$/i, "")
    .split(",")
    .map((x) => x.trim().replace(/[.\s]+$/, ""))
    .filter((x) => /^[\w.-]+$/.test(x));
}

/** "claude-opus-5-5" → [5, 5]; null for anything but an Opus. */
const opusVersion = (id: string): number[] | null => {
  const m = id.match(/^claude-opus-(\d+(?:-\d+)*)$/);
  return m ? m[1].split("-").map(Number) : null;
};
const newer = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
};

/** The newest Opus in the refusal's list (never the refused model itself); null when the error is not a refusal of
 *  the model or the list has no Opus. */
export function fallbackModel(error: string, refused: string): string | null {
  const list = advertised(error);
  if (!list) return null;
  let best: { id: string; v: number[] } | null = null;
  for (const id of list) {
    const v = opusVersion(id);
    if (v && id !== refused && (!best || newer(v, best.v))) best = { id, v };
  }
  return best?.id ?? null;
}

/** Starts with `model`; refused as not advertised, once more with the newest advertised Opus. Returns the model
 *  the thread really started with. Any other error, or a second refusal, goes to the caller as it is. */
export async function startWithModel<T>(model: string, start: (model: string) => Promise<T>, log: (...a: unknown[]) => void = () => {}): Promise<{ out: T; model: string }> {
  try {
    return { out: await start(model), model };
  } catch (e) {
    const next = fallbackModel((e as Error).message ?? "", model);
    if (!next) throw e;
    log(`model ${model} not advertised; starting with ${next}`);
    return { out: await start(next), model: next };
  }
}
