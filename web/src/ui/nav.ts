// Jumps into the module pages (from the Eingang, a session, a notification): where to land, and a
// counter `n` so the same jump twice still counts.
export type BuzzFocus = { c: string; ch: string; root?: string; id?: string; n: number };
export type WaFocus = { chat: string; id?: string; n: number };
export type MailFocus = { box: string; thread?: string; n: number };

/** Where the stage is: Jeff, the Eingang, an area, a session, a module page, the parts catalogue. */
/** A Bereich (or Jeff's own) with a session open in the thread pane: `bereich:<id>|<session>`, `jeff|<session>`. */
export type View = "heute" | "jeff" | `jeff|${string}` | "eingang" | `bereich:${string}` | `session:${string}` | "buzz" | "mail" | "whatsapp" | "browser" | "kalender" | "bauteile";
