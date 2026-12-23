// Closing the browser at the end of a browser test. Chrome itself is gone at once, but Playwright waits until every
// helper process Chrome started has let go of its pipes, which took 35 s to minutes with several tests side by side
// (23 Dec 2026, koordinator). By then every test has its result: 3 s are enough, and --test-force-exit ends the rest.
import type { Browser } from "playwright-core";

export const endBrowser = (b: Browser | undefined) => Promise.race([b?.close(), new Promise((r) => setTimeout(r, 3000))]);
