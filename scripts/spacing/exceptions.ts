// The registered exceptions to the spacing scale: exactly DESIGN.md "Spacing", point 6 (spacing.test.ts compares both).
// A comment in the code allows nothing. An entry allows one value of one property on one selector, and only while the
// radius rule holds there: outer radius = inner radius + this distance (checked against the CSS).
export type CssException = { where: string; value: number; file: string; selector: string; prop: string; outer: number; inner: number; innerFrom: { file: string; selector: string } | "round control" };

export const CSS_EXCEPTIONS: CssException[] = [
  { where: "Navbar islands", value: 5, file: "web/src/ui/shell.css", selector: ".rd .tb-isl", prop: "padding", outer: 14, inner: 9, innerFrom: { file: "web/src/ui/shell.css", selector: ".rd :is(.tb-b, .tb-ib, .tb-search)" } },
  { where: "Composer, one row", value: 5, file: "web/src/ui/components.css", selector: ".rd .rd-pill", prop: "padding", outer: 20, inner: 15, innerFrom: "round control" },
  { where: "Composer, one row", value: 5, file: "web/src/ui/composer.css", selector: ".rd .rd-cinl .rd-pill.inline", prop: "padding", outer: 20, inner: 15, innerFrom: "round control" },
  { where: "`.nb-switch`", value: 3, file: "web/src/ui/views/views.css", selector: ".rd .nb-switch", prop: "padding", outer: 10, inner: 7, innerFrom: { file: "web/src/ui/views/views.css", selector: ".rd .nb-sw" } },
];

/** iPhone: sums written exactly like this are one registered measure; the same number as a literal is not. */
export const SWIFT_EXCEPTIONS: { where: string; value: number; expr: string }[] = [{ where: "iPhone content edge", value: 20, expr: "T.pad+T.inset" }];

/** Rendered Markdown keeps outer margins on its elements (DESIGN.md "Spacing", point 2); its values follow the scale. */
export const MARKDOWN = [".rd-jt", ".rd-note-md", ".mo-text", ".mo-jsumt", ".mo-askturn", ".bz-bubble", ".bz-cnv", ".rd-fmd", ".rd-ed", ".rd-doc-read", ".rd-mt-md"];
