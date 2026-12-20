// Markdown for every place Jeff shows it: Streamdown (Vercel) as the parser, our own plain elements as the
// output. Streamdown's own renderers carry Tailwind classes and extra controls (table menus, link dialogs,
// copy buttons); Jeff has no Tailwind, so every element it would style is replaced here by the bare tag, and
// the look stays in our CSS (chat.css and friends). What Streamdown adds over react-markdown:
//   - while an answer streams, half-written Markdown (an open code fence, half a table, a lone **) is closed
//     for display (remend), so it does not flip between raw and formatted on every token;
//   - the text is split into blocks that render once each, so a growing answer only redraws its last block.
// No raw HTML (streamdown/core leaves rehype-raw out), links open outside the app. Written with
// createElement, not JSX, so node's tests can render it (web/src/lib/sd.test.ts).
import { createElement, memo, type ComponentType, type ReactNode } from "react";
import { Streamdown, type Components } from "streamdown/core";

type Plain = { node?: unknown; children?: ReactNode; [k: string]: unknown };
const bare = (tag: string) => {
  const C = ({ node: _n, ...p }: Plain) => createElement(tag, p);
  C.displayName = `md-${tag}`;
  return C;
};
// Exactly the tags Streamdown renders with its own components; everything else it leaves to the plain tag.
const TAGS = ["p", "ol", "ul", "li", "hr", "strong", "h1", "h2", "h3", "h4", "h5", "h6", "table", "thead", "tbody", "tr", "th", "td", "blockquote", "code", "pre", "img", "sup", "sub", "section"];
const link = ({ node: _n, href, children }: Plain) => createElement("a", { href, target: "_blank", rel: "noreferrer" }, children);
export const PLAIN: Components = { ...Object.fromEntries(TAGS.map((t) => [t, bare(t)])), a: link } as unknown as Components;

/** Our components over the plain ones (a component map from a caller, e.g. Rich's MD). */
export const withPlain = (c?: Components): Components => (c ? { ...PLAIN, ...c } : PLAIN);

const NO_LINK_DIALOG = { enabled: false } as const;

export type MarkdownProps = {
  text: string;
  /** The text still grows (a live answer): close half-written Markdown for display. */
  streaming?: boolean;
  /** Overrides for single tags, merged over the plain ones. Pass a stable object (module level or memo). */
  components?: Components;
};

/** Markdown → React, without any Streamdown styling. */
export const Markdown = memo(function Markdown({ text, streaming = false, components = PLAIN }: MarkdownProps) {
  return createElement(Streamdown as ComponentType<Record<string, unknown>>, {
    className: "rd-sd",
    mode: "streaming",
    parseIncompleteMarkdown: streaming,
    isAnimating: streaming,
    controls: false,
    linkSafety: NO_LINK_DIALOG,
    components,
    children: text,
  });
});
