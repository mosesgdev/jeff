import { useLayoutEffect, useRef } from "react";
import { Stand } from "./stand.ts";

/** A message list that opens at its last message and follows it; who scrolled up keeps his line (lib/stand.ts, the same
 *  rules as the session chat). `reset`: another list, at its end again. `sent`: how many of his own messages are on their
 *  way; one more takes him to the end. */
export function useStickToBottom<T extends HTMLElement = HTMLDivElement>({ reset, sent = 0 }: { reset?: unknown; sent?: number } = {}) {
  const box = useRef<T>(null);
  const stand = useRef<Stand | null>(null);
  useLayoutEffect(() => {
    if (!box.current) return;
    const s = (stand.current = new Stand(box.current, true));
    return () => (s.end(), void (stand.current = null));
  }, []);
  useLayoutEffect(() => stand.current?.toEnd(), [reset]);
  const was = useRef(sent);
  useLayoutEffect(() => {
    if (sent > was.current) stand.current?.toEnd();
    was.current = sent;
  }, [sent]);
  return { box, stand };
}
