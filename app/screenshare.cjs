// "Bildschirm teilen" in a GPT Live call (web/src/lib/liveShare.ts, getDisplayMedia): macOS' own picker asks Alex
// which window or screen. Without that picker (before macOS 15) the request is refused: Jeff never takes the whole
// screen by itself. Set on the Jeff page's session only; Jeff's browser (app/browser.cjs) has its own partition.
const SETTINGS = "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";

function allowScreenShare(session) {
  session.setDisplayMediaRequestHandler((_req, callback) => callback(null), { useSystemPicker: true });
}

function screenShareHandlers(systemPreferences, shell) {
  return {
    // macOS lists no permission. The system picker needs none, so this only explains a refusal, it never stops a try.
    "shell:screen-blocked": () => process.platform === "darwin" && systemPreferences.getMediaAccessStatus("screen") !== "granted",
    "shell:screen-settings": () => shell.openExternal(SETTINGS),
  };
}

module.exports = { allowScreenShare, screenShareHandlers, SETTINGS };
