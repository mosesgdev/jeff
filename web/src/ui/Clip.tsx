// One line of text that ends in "…" when it does not fit, with no space before the "…" (Alex, 15 Dec: CSS's
// ellipsis keeps a space it cut after, "Sub-Sessions …"). Measured with the element's own font on a canvas, never by
// rewriting the DOM; CSS ellipsis stays as the fallback. Only for a box whose width does not depend on its text
// (flex: 1, min-width: 0): the full title is in `title`.
import { useLayoutEffect, useRef, useState } from "react";
import { fitText } from "../lib/fitText.ts";

let ctx: CanvasRenderingContext2D | null = null;
const width = (t: string, font: string) => {
  ctx ??= document.createElement("canvas").getContext("2d");
  if (!ctx) return 0;
  ctx.font = font;
  return ctx.measureText(t).width;
};

export function Clip({ text, className, title }: { text: string; className?: string; title?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(text);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const cs = getComputedStyle(el);
      const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const room = el.clientWidth - 0.5;
      setShown(room > 0 ? fitText(text, room, (t) => width(t, font)) : text);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);
  return (
    <span ref={ref} className={className} title={title}>
      {shown}
    </span>
  );
}
