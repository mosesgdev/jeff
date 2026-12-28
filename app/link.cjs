// jeff:// links from the native Mac launcher (mac/): jeff://session/<id>, jeff://bereich/<id>, jeff://view/<view>,
// plain jeff:// brings the window forward. Anything else is ignored (null). Any web page can open such a link, so a link
// only ever shows a view: it never starts a call (that would open the microphone), see app/launcher.cjs callLink.
function viewOfLink(link) {
  let u;
  try {
    u = new URL(link);
  } catch {
    return null;
  }
  if (u.protocol !== "jeff:") return null;
  let rest;
  try {
    rest = decodeURIComponent(u.pathname.replace(/^\/+/, ""));
  } catch {
    return null;
  }
  const ok = /^[\w~:.@-]{1,200}$/.test(rest);
  if ((u.hostname === "session" || u.hostname === "bereich") && ok) return `${u.hostname}:${rest}`;
  if (u.hostname === "view" && ok) return rest;
  return u.hostname || rest ? null : "";
}

module.exports = { viewOfLink };
