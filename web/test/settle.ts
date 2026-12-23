// A page glides in when it opens (rd-rise-soft: 0.4 s, moved and scaled). Whoever reads coordinates meanwhile gets them a
// few px off: the reason buzz.browser ("history") and kalender.browser (sweeping) went red now and then on 23 Dec 2026.
import type { Page } from "playwright-core";

/** Waits until nothing that contains or is `sel` moves any more (endless ones, like a spinner's, do not count). */
export const settled = (p: Page, sel: string) =>
  p.waitForFunction((s) => {
    const el = document.querySelector(s);
    return !!el && !document.getAnimations().some((a) => a.playState !== "finished" && Number.isFinite(Number(a.effect?.getComputedTiming().endTime)) && ((a.effect as KeyframeEffect).target?.contains(el) ?? false));
  }, sel);
