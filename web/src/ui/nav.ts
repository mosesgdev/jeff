// Jumps into the module pages (from the Eingang, a session, a notification): where to land, and a
// counter `n` so the same jump twice still counts.
export type BuzzFocus = { c: string; ch: string; root?: string; id?: string; n: number };
export type MailFocus = { box: string; thread?: string; n: number };

/** Where the stage is: Jeff, the Eingang, an area, a session, a module page, the parts catalogue. */
export type View = "jeff" | "eingang" | `bereich:${string}` | `session:${string}` | "buzz" | "mail" | "browser" | "bauteile";
