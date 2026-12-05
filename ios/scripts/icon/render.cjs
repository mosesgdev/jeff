// Renders the app icon from Jeff's own 3D model (web/src/ui/jeffAvatar.ts, copied by sync-avatar.sh),
// in its dark look: white head, dark hat with the white rim, on black, framed close like Grok's icon.
// Needs Playwright: NODE_PATH=<a node_modules with playwright> node scripts/icon/render.cjs
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 });
  await p.goto(`file://${__dirname}/render.html?sz=1180&x=-78&y=-40`);
  await p.waitForTimeout(800);
  await p.screenshot({ path: path.join(__dirname, '../../Jeff/Resources/Assets.xcassets/AppIcon.appiconset/icon.png') });
  await b.close();
})();
