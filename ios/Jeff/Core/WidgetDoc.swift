// `::preview{file="/abs/x.html"}` on the iPhone: the document a widget's WKWebView gets, and the gate for its sends.
// The same contract as the web (web/src/lib/widget.ts): a CSP that forbids every request (no fetch, no pictures or
// frames from anywhere but data:/blob:, scripts inline or from the chart CDNs), Jeff's tokens under the names
// Hermes' prompt teaches (--foreground, --muted-foreground, --accent, --border, --card), the app font, no margins,
// a transparent ground, all before the file's own styles. The frame script reports the content height and asks to
// send `data-hermes-send` / `hermes.send` text, only after a real tap; the app checks again (Design/Widget.swift).
import Foundation

enum WidgetDoc {
  static let minHeight: Double = 40
  static let maxHeight: Double = 1200
  static let startHeight: Double = 160
  static let maxBytes = 2 * 1024 * 1024
  static let sendMax = 500
  static let sendGap: TimeInterval = 1
  /// How long after Alex's tap into the widget a send counts as his (one send per tap).
  static let tapWindow: TimeInterval = 1.5

  static let csp = "default-src 'none'; script-src 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://unpkg.com; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'"

  /// The prelude's CSS from resolved token values (name → value); values that could break out are dropped.
  static func themeCSS(vars: [(String, String)], font: String, dark: Bool) -> String {
    let bad = CharacterSet(charactersIn: "<>{};")
    let v = vars.filter { $0.0.range(of: #"^--[\w-]+$"#, options: .regularExpression) != nil && $0.1.rangeOfCharacter(from: bad) == nil }.map { "\($0.0):\($0.1)" }.joined(separator: ";")
    let f = font.isEmpty || font.rangeOfCharacter(from: bad) != nil ? "" : "font-family:\(font);"
    return ":root{color-scheme:\(dark ? "dark" : "light");\(v)}html,body{margin:0;padding:0;background:transparent;color:var(--foreground,inherit);-webkit-text-size-adjust:100%;\(f)}"
  }

  /// The script in the widget: size reports, theme swaps (window.__jeffTheme), hermes.send after a real tap.
  static let script = """
  <script>(function(){var lastH=0,n=0,w={};var H=window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.jeff;
  function up(m){H&&H.postMessage(m)}
  function post(){var d=document.documentElement,b=document.body;var h=b?Math.ceil(Math.max(b.scrollHeight,b.getBoundingClientRect().bottom+(window.scrollY||0))):(d?d.scrollHeight:0);if(Math.abs(h-lastH)>1){lastH=h;up({type:"size",height:h})}}
  var ro=typeof ResizeObserver==="function"?new ResizeObserver(post):null;ro&&ro.observe(document.documentElement);
  function body(){ro&&document.body&&ro.observe(document.body);post()}
  document.body?body():addEventListener("DOMContentLoaded",body);addEventListener("load",post);
  window.__jeffTheme=function(css){var s=document.getElementById("jeff-theme");if(s)s.textContent=css};
  window.__jeffAck=function(id,a){if(w[id]){var r=w[id];delete w[id];r(a)}};
  function send(p){if(typeof p!=="string"||!p.trim())return Promise.resolve({ok:false,error:"invalid"});
  var u=navigator.userActivation;if(u&&!u.isActive)return Promise.resolve({ok:false,error:"no-click"});
  var id=++n;return new Promise(function(res){var k=setTimeout(function(){if(w[id]){delete w[id];res({ok:false,error:"undelivered"})}},5000);
  w[id]=function(a){clearTimeout(k);res(a)};up({type:"send",id:id,text:p})})}
  window.hermes={send:send,maxLength:\(sendMax)};
  addEventListener("click",function(e){if(!e.isTrusted)return;var el=e.target&&e.target.closest?e.target.closest("[data-hermes-send]"):null;if(el)send(el.getAttribute("data-hermes-send")||"")},true)})()</script>
  """

  /// The document: CSP, prelude and script first in the head (a doctype stays first).
  static func document(_ html: String, css: String) -> String {
    let head = "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta http-equiv=\"Content-Security-Policy\" content=\"\(csp)\"><style id=\"jeff-theme\">\(css)</style>\(script)"
    func after(_ pattern: String) -> String.Index? { html.range(of: pattern, options: [.regularExpression, .caseInsensitive]).map(\.upperBound) }
    if let h = after(#"<head\b[^>]*>"#) { return String(html[..<h]) + head + String(html[h...]) }
    let at = after(#"<html\b[^>]*>"#) ?? after(#"^\s*<!doctype[^>]*>"#) ?? html.startIndex
    return String(html[..<at]) + "<head>\(head)</head>" + String(html[at...])
  }

  enum SendResult: Equatable { case ok(String), refused(String) }
  /// The app's gate for a send request: text, a real tap shortly before (and not used by an earlier send), the gap.
  static func check(text raw: Any?, tapAt: Date?, usedTap: Date?, lastSend: Date?, now: Date = Date()) -> SendResult {
    // Never a slash command (/model, /btw …): a widget asks in words, it does not run commands.
    guard let text = (raw as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty, !text.hasPrefix("/") else { return .refused("invalid") }
    guard text.count <= sendMax else { return .refused("too-long") }
    guard let tap = tapAt, now.timeIntervalSince(tap) <= tapWindow, tap != usedTap else { return .refused("no-click") }
    if let last = lastSend, now.timeIntervalSince(last) < sendGap { return .refused("too-fast") }
    return .ok(text)
  }
}
