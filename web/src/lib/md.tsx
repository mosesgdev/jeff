// Markdown for agent and chat text: GitHub flavour, links open outside the app, no raw HTML (lib/sd.ts).
import { Markdown } from "./sd.ts";

export function Md({ text }: { text: string }) {
  return <Markdown text={text} />;
}
