// Shiki themes for code in answers, light and dark, from Jeff's own tokens (web/src/ui/tokens.css): ink for the
// code, the quieter inks for comments and punctuation, Jeff's slate (--mention) for keywords, the warm tint
// line's brown for strings and numbers. No other hue, no blue (blue means "needs you", DESIGN.md).
// Shiki needs concrete colours, so the values are copied here; keep them in step with tokens.css.

type Theme = { name: string; type: "light" | "dark"; colors: Record<string, string>; settings: { scope?: string[]; settings: { foreground?: string; fontStyle?: string } }[] };

const theme = (name: string, type: "light" | "dark", c: { ink: string; ink2: string; ink3: string; kw: string; str: string; bg: string }): Theme => ({
  name,
  type,
  colors: { "editor.background": c.bg, "editor.foreground": c.ink },
  settings: [
    { settings: { foreground: c.ink } },
    { scope: ["comment", "punctuation.definition.comment", "string.comment"], settings: { foreground: c.ink3, fontStyle: "italic" } },
    { scope: ["keyword", "storage", "storage.type", "storage.modifier", "keyword.operator.new", "keyword.control", "variable.language", "support.type.primitive", "entity.name.tag"], settings: { foreground: c.kw } },
    { scope: ["string", "string.quoted", "string.template", "constant.numeric", "constant.language", "constant.character", "markup.inline.raw", "support.constant"], settings: { foreground: c.str } },
    { scope: ["entity.name.function", "support.function", "meta.function-call", "entity.name.type", "entity.name.class", "support.class", "entity.other.attribute-name"], settings: { foreground: c.ink, fontStyle: "" } },
    { scope: ["punctuation", "meta.brace", "keyword.operator", "punctuation.separator", "punctuation.terminator"], settings: { foreground: c.ink2 } },
    { scope: ["variable.parameter", "variable.other.property", "meta.object-literal.key", "support.type.property-name"], settings: { foreground: c.ink } },
    { scope: ["markup.heading", "markup.bold"], settings: { fontStyle: "bold" } },
    { scope: ["markup.italic"], settings: { fontStyle: "italic" } },
    { scope: ["markup.deleted"], settings: { foreground: c.ink3 } },
  ],
});

/** --ink90 / --ink2 / --ink3 / --mention / tint line (150,120,60) darkened for 4.5:1 on --inset. */
export const CODE_LIGHT = theme("jeff-light", "light", { ink: "#333333", ink2: "#666666", ink3: "#767676", kw: "#4f6283", str: "#7a5a1e", bg: "#f6f6f6" });
/** The same roles on dark --inset (#222). */
export const CODE_DARK = theme("jeff-dark", "dark", { ink: "#dcdcdc", ink2: "#a8a8a8", ink3: "#858585", kw: "#9fb1cf", str: "#c8aa6e", bg: "#222222" });
