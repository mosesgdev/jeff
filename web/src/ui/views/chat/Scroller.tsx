// The session chat's scroller: shadcn's headless MessageScroller (@shadcn/react, MIT, no styles, no Radix).
// It follows the newest message while Jeff writes, lets go the moment Alex scrolls up (wheel, keys, touch, or
// dragging the scrollbar upward) and follows again once he is back at the end. On top of it, Jeff remembers
// per session where Alex stood: a session he left in the middle opens at that message again, one he left at
// the end opens at the end. Buzz and WhatsApp keep lib/stick.ts.
// No styling is taken over: the viewport is our .rd-scr (scroll.css), the content our .rd-chat.
import { useLayoutEffect, useRef, type ReactNode, type RefObject, type UIEvent } from "react";
import { MessageScroller, useMessageScroller } from "@shadcn/react/message-scroller";

/** One message in the chat; the id lets the scroller find it again. */
export const ChatItem = MessageScroller.Item;
/** The column of messages (the scroller watches it grow). */
export const ChatContent = MessageScroller.Content;

export type ChatScrollApi = { toEnd: (smooth?: boolean) => void; toMessage: (id: string) => void };

/** Within this of the end the chat follows again. Small, so a slow trackpad scroll upward is not pulled back. */
const FOLLOW = 16;
/** Within this of the end a session counts as left "at the end" (the old hook's 60px). */
const EDGE = 60;
/** Where Alex left each session in this window: the first message in view and how far it was scrolled past. */
const left = new Map<string, { id: string; offset: number }>();

type Props = { sid: string; ready: boolean; api: RefObject<ChatScrollApi | null>; className?: string; onScroll?: (e: UIEvent<HTMLDivElement>) => void; children: ReactNode };

/** Key it by the session id: a new session starts a new scroller. */
export function ChatScroll(p: Props) {
  return (
    <MessageScroller.Provider autoScroll defaultScrollPosition="end" scrollEdgeThreshold={FOLLOW}>
      <Viewport {...p} />
    </MessageScroller.Provider>
  );
}

function Viewport({ sid, ready, api, className, onScroll, children }: Props) {
  const ms = useMessageScroller();
  api.current = { toEnd: (smooth) => void ms.scrollToEnd({ behavior: smooth ? "smooth" : "auto" }), toMessage: (id) => void ms.scrollToMessage(id, { align: "start", behavior: "smooth" }) };
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const remember = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const el = box.current;
      if (!el || !ready) return;
      if (el.scrollHeight - el.scrollTop - el.clientHeight < EDGE) return void left.delete(sid);
      const top = el.getBoundingClientRect().top;
      for (const m of el.querySelectorAll<HTMLElement>("[data-message-id]")) {
        const r = m.getBoundingClientRect();
        if (r.bottom > top) return void left.set(sid, { id: m.dataset.messageId!, offset: top - r.top });
      }
    });
  };
  // Back where Alex left it, once the messages are there (before the first paint, so it never flashes the end).
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (restored.current || !ready) return;
    restored.current = true;
    const at = left.get(sid);
    if (at) ms.scrollToMessage(at.id, { align: "start", scrollMargin: -at.offset });
  }, [ready, sid, ms]);
  useLayoutEffect(() => () => cancelAnimationFrame(frame.current), []);
  // Any wheel or key in the list lets go of the end (MessageScroller); one that points down or sideways (over a wide
  // table) while the list is already at the end moves nothing, so no scroll event would ever pick the end up again: do it here. Typing
  // in a field inside the chat (a question card's answer) is no scrolling at all.
  const down = () => {
    const el = box.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW) ms.scrollToEnd();
  };
  return (
    <MessageScroller.Viewport
      ref={box}
      className={className}
      aria-label="Verlauf"
      onScroll={(e) => {
        remember();
        onScroll?.(e);
      }}
      onWheel={(e) => (e.deltaY > 0 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) && down()}
      onKeyDown={(e) => {
        const typing = !!(e.target as HTMLElement).closest?.("textarea, input, [contenteditable]");
        if (typing || ["ArrowDown", "PageDown", "End"].includes(e.key) || (e.key === " " && !e.shiftKey)) down();
      }}
    >
      {children}
    </MessageScroller.Viewport>
  );
}
