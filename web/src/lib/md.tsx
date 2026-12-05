// Markdown for agent and chat text: GitHub flavour, links open outside the app, no raw HTML.
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

export function Md({ text }: { text: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }}>
      {text}
    </ReactMarkdown>
  );
}
