// Which links Jeff reads for a preview card, and what it takes from the page. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHead, previewable, publicAddress } from "./preview.ts";

test("only public https pages on 443, as in Buzz", () => {
  assert.ok(previewable("https://meet.google.com/abc-defg-hij"));
  for (const u of ["http://example.org/", "https://user:pw@site.de/", "https://site.de:8443/", "https://127.0.0.1/", "https://10.0.0.1/", "https://0x7f.1/", "https://printer.local/", "https://box.ts.net/", "https://localhost/", "https://intranet/", "https://a.internal/x", "ftp://site.de/"])
    assert.equal(previewable(u), null, u);
});

test("private, loopback, link-local and shared addresses are refused", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.95", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:192.168.0.1", "224.0.0.1"]) assert.equal(publicAddress(ip), false, ip);
  for (const ip of ["142.250.185.78", "172.32.0.1", "2a00:1450:4001::200e", "::ffff:8.8.8.8"]) assert.equal(publicAddress(ip), true, ip);
});

test("title, site and picture from og: meta, else <title>", () => {
  assert.deepEqual(parseHead(`<head><meta property="og:title" content="Meet &amp; Co"><meta property="og:site_name" content='Google Meet'><meta property="og:image" content="/logo.png"><title>x</title>`), { title: "Meet & Co", siteName: "Google Meet", image: "/logo.png" });
  assert.deepEqual(parseHead(`<title> Nur   Titel </title>`), { title: "Nur Titel", siteName: undefined, image: undefined });
});
