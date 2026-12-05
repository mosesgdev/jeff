import { test } from "node:test";
import assert from "node:assert/strict";
import { safeMailHtml } from "./html.ts";
import { addresses, rawMail } from "./compose.ts";

const cid = (c: string) => `/cid/${c}`;

test("remote images go through the proxy, entities decoded", () => {
  const out = safeMailHtml(`<img src="https://x.com/a.png?a=1&amp;b=2" width=10>`, cid);
  assert.match(out, /src="\/api\/mail\/image\?u=https%3A%2F%2Fx\.com%2Fa\.png%3Fa%3D1%26b%3D2"/);
});
test("cid, background, style url and srcset are rewritten", () => {
  const out = safeMailHtml(`<td background="http://x.com/bg.jpg" style="background:url('https://x.com/s.png')"><img src="cid:logo@1" srcset="https://x.com/1.png 1x, https://x.com/2.png 2x">`, cid);
  assert.match(out, /background="\/api\/mail\/image\?u=http%3A%2F%2Fx\.com%2Fbg\.jpg"/);
  assert.match(out, /url\(&quot;\/api\/mail\/image\?u=https%3A%2F%2Fx\.com%2Fs\.png&quot;\)/);
  assert.match(out, /src="\/cid\/logo@1"/);
  assert.match(out, /srcset="\/api\/mail\/image\?u=https%3A%2F%2Fx\.com%2F1\.png 1x, \/api\/mail\/image\?u=https%3A%2F%2Fx\.com%2F2\.png 2x"/);
});
test("scripts, handlers, base and remote css go", () => {
  const out = safeMailHtml(`<base href="https://evil"><link rel=stylesheet href="https://t.co/x.css"><script>alert(1)</script><a href="javascript:x()" onclick="y()">a</a><img src="file:///etc/passwd">`, cid);
  assert.doesNotMatch(out, /script|onclick|<base|<link|javascript:|file:/);
});
test("addresses and multipart raw", () => {
  assert.deepEqual(addresses(`"Doe, Jane" <Jane@X.com>, b@y.de`), ["jane@x.com", "b@y.de"]);
  const raw = Buffer.from(rawMail({ from: "a@b.c", to: ["x@y.z"], cc: [], bcc: ["h@i.j"], subject: "Grüße", body: "hi", files: [{ name: "ä.pdf", mime: "application/pdf", data: Buffer.from("x") }] }), "base64url").toString();
  assert.match(raw, /Subject: =\?UTF-8\?B\?/);
  assert.match(raw, /Bcc: h@i\.j/);
  assert.match(raw, /multipart\/mixed/);
  assert.match(raw, /filename\*=UTF-8''%C3%A4\.pdf/);
});
