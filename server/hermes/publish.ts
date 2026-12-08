// Real Claude artifacts for Hermes sessions (no T3 needed): an HTML file the agent wrote is published with
// Claude Code's built-in Artifact tool (behind CLAUDE_CODE_ARTIFACT=1), on this machine, under the Claude
// account Claude Code is logged in with. The result is a claude.ai/artifact link, private to that account,
// which the chat shows as a card (::artifact{url title}) and opens in the browser pane.
//
//   CLAUDE_CODE_ARTIFACT=1 claude -p "<publish instruction>" --tools Artifact,Read --permission-mode dontAsk …
//
// Only .html files with a plain name inside the folders /api/media may serve (resolveMedia: Hermes' caches,
// JEFF_MEDIA_ROOTS), never key material. An update names the artifact's own claude.ai link (publish with url =
// update in place). One publish at a time (a second call gets 503); each has a time limit.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { HttpError } from "../core/http.ts";
import { resolveMedia } from "./media.ts";

/** Where agents write the pages they publish (inside Hermes' cache, so resolveMedia allows them). */
export const ARTIFACT_DIR = join(homedir(), ".hermes/cache/artifacts");

const ART_URL = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9_-]{6,64}/;
const ICONS = new Set(["document", "chart", "calendar", "map", "code", "image", "table", "slides", "mail", "web"]);

export function claudeBin(): string {
  const cands = [process.env.JEFF_CLAUDE_BIN, join(homedir(), ".local/bin/claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude"];
  return cands.find((c) => !!c && existsSync(c)) ?? "claude";
}

export type PublishInput = { path: string; icon?: string; url?: string };

/** A plain file name: nothing in it can read as an instruction to the publishing run. */
const SAFE_NAME = /^[\w.-]{1,120}\.html$/;

let busy = false;

/** Publishes (or, with `url`, updates) the page; resolves with its claude.ai link and the time (the card's "Stand"). The page's own <title> names
 *  it: nothing the agent writes besides the checked path, the icon and the link reaches the run's instruction. */
export async function publishArtifact(input: PublishInput): Promise<{ url: string; updated: string }> {
  // One at a time, and a caller never waits in a queue past its own timeout: a second call is turned away
  // (checked before anything is awaited, so two calls can never both pass).
  if (busy) throw new HttpError(503, "Gerade wird schon ein Artefakt veröffentlicht. In einer Minute erneut versuchen.");
  busy = true;
  try {
    return await publish(input);
  } finally {
    busy = false;
  }
}

async function publish(input: PublishInput): Promise<{ url: string; updated: string }> {
  const f = await resolveMedia(String(input.path ?? ""));
  if (!f || !/^text\/html/.test(f.type) || !SAFE_NAME.test(basename(f.path)) || !/^[\w./-]+$/.test(f.path))
    throw new HttpError(403, `Nur .html-Dateien mit einfachem Namen (Buchstaben, Ziffern, - _ .) in ${ARTIFACT_DIR} lassen sich veröffentlichen.`);
  const update = input.url ? String(input.url).trim().replace(/\/$/, "") : "";
  if (update && !new RegExp(`^${ART_URL.source}$`).test(update)) throw new HttpError(400, "url: nur ein claude.ai-Artefakt-Link (https://claude.ai/artifact/…)");
  const icon = ICONS.has(String(input.icon)) ? String(input.icon) : "document";
  {
    const prompt = update
      ? `Read the file ${f.path}, then update the existing artifact ${update} in place with the Artifact tool (action publish, file_path ${f.path}, url ${update}); if the tool asks you to read the artifact first, do that and publish again. Do not change the file. Reply with only the artifact URL.`
      : `Read the file ${f.path}, then publish it with the Artifact tool (action publish, file_path ${f.path}, icon ${icon}). Do not change the file. Reply with only the artifact URL.`;
    const out = await new Promise<string>((ok, fail) =>
      execFile(
        claudeBin(),
        // Only these two tools exist in the run, without asking, without MCP servers; it works in the file's folder.
        ["-p", prompt, "--tools", "Artifact,Read", "--allowedTools", "Artifact,Read", "--permission-mode", "dontAsk", "--strict-mcp-config", "--output-format", "json"],
        { cwd: dirname(f.path), env: { ...process.env, CLAUDE_CODE_ARTIFACT: "1" }, timeout: Number(process.env.JEFF_PUBLISH_TIMEOUT_MS ?? 180_000), maxBuffer: 4 * 1024 * 1024 },
        (e, stdout, stderr) => (e ? fail(new HttpError(502, `Veröffentlichen fehlgeschlagen: ${(String(stderr) || e.message).trim().slice(0, 300)}`)) : ok(String(stdout))),
      ),
    );
    let r: { is_error?: boolean; result?: unknown };
    try {
      r = JSON.parse(out);
    } catch {
      throw new HttpError(502, `Claude Code hat unerwartet geantwortet: ${out.trim().slice(0, 200)}`);
    }
    const reply = String(r.result ?? "").trim().replace(/^[`<\s]+|[`>\s.]+$/g, "");
    // Only a run without error whose whole answer is one link counts; anything else is a failure, also for updates.
    if (r.is_error || !new RegExp(`^${ART_URL.source}/?$`).test(reply)) throw new HttpError(502, `Nicht veröffentlicht: ${reply.slice(0, 300) || "keine Antwort"}`);
    // An update keeps its link (the tool may answer with the other form of the same artifact's link).
    return { url: update || reply.replace(/\/$/, ""), updated: new Date().toISOString() };
  }
}
