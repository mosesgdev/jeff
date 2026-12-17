// Jeff's reply draft for an Eingang card (server/eingang/replies.ts). The server makes it once per card in the
// background and puts it on the source's own item (`draft` = the text, `reply` = where it stands); a change
// comes in live as eingang.draft. "Entwurf schreiben" (and "Steuern" on a card without one) asks for it now.
import { post } from "./api.ts";

/** ready: the draft is there · working: Jeff writes it · failed: it did not work · none: none yet, none coming. */
export type Reply = { key: string; state: "ready" | "working" | "failed" | "none"; error?: string };

export const requestDraft = (key: string) => post<{ reply: Reply }>("/api/eingang/draft", { key });
