// The macOS traffic lights: where they sit (the navigation form, "shell:nav") and whether they show (Fokusmodus,
// "shell:focus"). Electron puts them back to their default place whenever they are shown again
// (setWindowButtonVisibility(true)), and macOS does on a resize and when full screen ends: so the last place is kept
// here and set again after each of those.
const RAIL = { x: 16, y: 16 };
const NAVBAR = { x: 26, y: 28 };

function lights(win) {
  let pos = RAIL;
  let hidden = false;
  const place = () => {
    if (!win || win.isDestroyed?.()) return;
    if (hidden) return win.setWindowButtonVisibility?.(false);
    win.setWindowButtonVisibility?.(true);
    if (win.setWindowButtonPosition) win.setWindowButtonPosition(pos);
    else win.setTrafficLightPosition?.(pos);
  };
  for (const ev of ["resize", "leave-full-screen", "enter-full-screen"]) win.on(ev, place);
  return {
    nav(mode) {
      pos = mode === "top" ? NAVBAR : RAIL;
      place();
    },
    focus(on) {
      hidden = !!on;
      place();
    },
    place,
  };
}

module.exports = { lights, RAIL, NAVBAR };
