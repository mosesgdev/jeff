// A person's face in Buzz: their profile picture through Jeff's media proxy, else the initial. Agents get a
// square-ish mark (DESIGN.md §9).
import { useState } from "react";
import { buzzMediaSrc } from "../../lib/buzz.ts";
import { cx } from "../ui.tsx";

export function BuzzFace({ name, picture, bot, size = 28 }: { name: string; picture?: string; bot?: boolean; size?: number }) {
  const [bad, setBad] = useState(false);
  return (
    <span className={cx("mo-av", bot && "bot")} style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">
      {picture && !bad ? <img src={buzzMediaSrc(picture)} alt="" loading="lazy" onError={() => setBad(true)} /> : name.trim().slice(0, 1).toUpperCase()}
    </span>
  );
}
