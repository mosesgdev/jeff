// Session titles. A title has a source, as in Hermes (derived < llm < user): `derived` is a placeholder Jeff
// built from the prompt (its first words, a channel name, "Gespräch mit Jeff"), `llm` was written by a small
// model, `user` was typed by Alex (Fokus start dialog, a rename) or chosen on purpose by an agent. A title
// only ever replaces one of the same or a lower source: what Alex set is never overwritten.
import { gatewayClient } from "../hermes/client.ts";
import type { TitleSource } from "./types.ts";

const RANK: Record<TitleSource, number> = { derived: 0, llm: 1, user: 2 };
/** Records from before titles had a source count as placeholders. */
export const rankOf = (s: TitleSource | undefined) => RANK[s ?? "derived"];

/** Placeholders that say nothing about the session. */
const GENERIC = /^(gespräch mit jeff|hermes-session|t3-session|jeff|zitat|anhang|foto|\d+ fotos|side chat|new thread|neuer thread|untitled)$/i;

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/(…|\.\.\.)\s*$/, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** A title that is only the prompt's beginning (or a stock placeholder): Jeff may replace it with a better one. */
export function isPlaceholder(title: string, prompt: string): boolean {
  const t = norm(title);
  if (!t || GENERIC.test(title.trim())) return true;
  const p = norm(prompt.split("\n").filter((l) => !l.startsWith(">")).join(" ")) || norm(prompt);
  return p.startsWith(t);
}

/** The source of a title given at start: the caller's word if it named one, else derived for a prompt snippet. */
export function titleSourceOf(title: string, prompt: string, given?: unknown): TitleSource {
  if (given === "derived" || given === "llm" || given === "user") return given;
  return isPlaceholder(title, prompt) ? "derived" : "user";
}

/** A model's reply turned into a title, or null when it is not one (empty, an answer instead of a name). */
export function cleanTitle(raw: string): string | null {
  let t = String(raw ?? "").trim();
  try {
    const j = JSON.parse(t.replace(/^```(?:json)?\s*|\s*```$/g, ""));
    if (j && typeof j.title === "string") t = j.title;
  } catch {
    const m = t.match(/"title"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    if (m) t = m[1];
  }
  t = (t.split("\n").find((l) => l.trim()) ?? "")
    .replace(/^title:\s*/i, "")
    .replace(/^["'„“»«`]+|["'“”»«`]+$/g, "")
    .replace(/[.!?:;,]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!t || t.length > 80 || t.split(" ").length > 12) return null;
  return t;
}

const INSTRUCTIONS = [
  "You name chat sessions. Given the user's opening message, write a title that lets them find this conversation again in a list.",
  "Rules:",
  "- 3 to 7 words, sentence case (capitalize only the first word and proper nouns; German nouns stay capitalized).",
  "- Name what the user wants DONE, not that they asked a question.",
  "- Keep technical terms, filenames, ticket keys, numbers and error codes exact.",
  "- No trailing punctuation, no quotes, no 'Title:' prefix.",
  "- Never answer the message. Name it.",
  "- Write the title in the same language as the user's message.",
  'Reply with JSON only: {"title": "..."}',
].join("\n");

/** One short title from Hermes' own title model (`llm.oneshot`, task title_generation: the cheap auxiliary
 *  model Hermes names its sessions with), so Jeff needs no model key of its own. null when it fails. */
export async function modelTitle(text: string, profile?: string): Promise<string | null> {
  const input = text.replace(/\s+/g, " ").trim().slice(0, 1000);
  if (!input) return null;
  try {
    const r = await gatewayClient(profile).rpc<{ text?: string }>("llm.oneshot", { instructions: INSTRUCTIONS, input, task: "title_generation", max_tokens: 512, temperature: 0.2 }, 60_000);
    return cleanTitle(r?.text ?? "");
  } catch (e) {
    console.warn(`[sessions] title: ${(e as Error).message}`);
    return null;
  }
}
