// The session chat's scroller (lib/stand.ts decides where it stands): it follows the newest message while Jeff works, and
// who scrolled up keeps his line whatever happens above or below it. On top of it, Jeff remembers per session where Alex
// stood: a session he left in the middle opens at that line again, one he left at the end opens at the end.
// The viewport is our .rd-scr (scroll.css), the content our .rd-chat.
import { useLayoutEffect, useRef, type ComponentProps, type ReactNode, type RefObject, type UIEvent } from "react";
import { Stand, type Spot } from "../../../lib/stand.ts";

/** One message in the chat; the id (lib/chatKeys.ts) says which one. */
export const ChatItem = ({ messageId, ...p }: ComponentProps<"div"> & { messageId: string }) => <div data-message-id={messageId} {...p} />;
/** The column of messages. */
export const ChatContent = (p: ComponentProps<"div">) => <div {...p} />;

export type ChatScrollApi = { toEnd: (smooth?: boolean) => void };

/** Where Alex left each session in this window. */
const left = new Map<string, Spot>();

type Props = { sid: string; ready: boolean; api: RefObject<ChatScrollApi | null>; className?: string; onScroll?: (e: UIEvent<HTMLDivElement>) => void; children: ReactNode };

/** Key it by the session id: a new session starts a new scroller. */
export function ChatScroll({ sid, ready, api, className, onScroll, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const stand = useRef<Stand | null>(null);
  api.current = { toEnd: (smooth) => stand.current?.toEnd(smooth) };
  // Back where Alex left it, once the messages are there (before the first paint, so it never flashes the end).
  const opened = useRef(false);
  useLayoutEffect(() => {
    const s = (stand.current = new Stand(box.current!));
    return () => {
      const spot = s.spot();
      if (spot) left.set(sid, spot);
      else if (opened.current) left.delete(sid);
      s.end();
      stand.current = null;
    };
  }, [sid]);
  useLayoutEffect(() => {
    if (opened.current || !ready) return;
    opened.current = true;
    const at = left.get(sid);
    if (at) stand.current?.back(at);
  }, [ready, sid]);
  return (
    <div ref={box} className={className} role="region" aria-label="Verlauf" tabIndex={0} onScroll={onScroll}>
      {children}
    </div>
  );
}
