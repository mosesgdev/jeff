// Which code blocks in an answer get a Play button (Rich.tsx): shell blocks, and a block without a language
// that is one line looking like a command. What Play types into the session's terminal (SessionPane.tsx).

const SHELL = new Set(["sh", "bash", "zsh", "shell", "console", "shell-session", "shellsession"]);

/** First words that make a lone line without a language a command (not a sentence or a value). */
const CMD =
  /^(?:\.{1,2}\/|~\/|\/(?:usr|opt|bin)\/|scripts\/|(?:git|gh|cd|ls|ll|pwd|echo|cat|less|head|tail|grep|rg|find|fd|sed|awk|jq|curl|wget|ssh|scp|rsync|open|pnpm|npm|npx|yarn|bun|bunx|node|deno|tsx|python3?|pip3?|uv|uvx|brew|make|cargo|go|swift|xcodebuild|xcrun|docker|kubectl|mkdir|rm|rmdir|mv|cp|ln|touch|chmod|chown|tar|zip|unzip|kill|pkill|killall|ps|top|lsof|du|df|which|export|source|sudo|launchctl|defaults|tailscale|vercel|supabase|multica|agent-op|op|zsh|bash|sh|env|code|vim|nvim|claude|codex|hermes|psql|sqlite3|tmux|diff|wc|sort|xargs|date|say|caffeinate|networksetup|scutil|dig|ping|nc|whoami|hostname|uname|clear)(?=\s|$))/;

/** The command to run for a code block, or null when it gets no Play button. `console` drops the leading `$ `. */
export function shellCommand(lang: string, text: string): string | null {
  const l = lang.toLowerCase();
  const t = text.replace(/\n+$/, "");
  if (!t.trim()) return null;
  if (SHELL.has(l)) {
    if (l === "console" || l === "shell-session" || l === "shellsession") {
      const lines = t.split("\n");
      // A console transcript: only the prompted lines are commands (the rest is output).
      if (lines.some((x) => /^\s*\$ /.test(x))) return lines.filter((x) => /^\s*\$ /.test(x)).map((x) => x.replace(/^\s*\$ /, "")).join("\n");
    }
    return t;
  }
  if (l) return null;
  const line = t.trim().replace(/^\$ /, "");
  if (t.includes("\n") || line.length > 400 || !CMD.test(line)) return null;
  return line;
}

/** What goes down the terminal for a command: one bracketed paste for several lines (the shell takes them as
 *  one input when it asked for bracketed paste), then Enter. */
export function terminalInput(cmd: string, bracketed: boolean): string {
  const body = cmd.replace(/\r?\n/g, "\r");
  return (bracketed && cmd.includes("\n") ? `\x1b[200~${body}\x1b[201~` : body) + "\r";
}
