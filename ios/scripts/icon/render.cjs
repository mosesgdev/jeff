// Renders the app icon from Jeff's own 3D model (web/src/ui/jeffAvatar.ts, copied by sync-avatar.sh),
// in its dark look (white head, dark hat with the white rim, on black), framed like Grok's icon:
// the hat filling the top, the head big, tilted and cut off at the bottom right, soft shading on the head only. Only the tessellation is made finer for the big size.
// Needs Playwright: NODE_PATH=<a node_modules with playwright> node scripts/icon/render.cjs [query] [out.png]
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const QUERY = process.argv[2] || 'sz=1545&x=-67&y=-89&r=-27&sh=610,730&hc=688,846,375';
const OUT = process.argv[3] || path.join(__dirname, '../../Jeff/Resources/Assets.xcassets/AppIcon.appiconset/icon.png');
const fine = (js) => js
  .replace('SG=48', 'SG=192')
  .replace('i<=16;i++){const a=-Math.PI/2+i/16', 'i<=64;i++){const a=-Math.PI/2+i/64')
  .replace('i<=10;i++){const a=-Math.PI/2+i/10*Math.PI,row=[];for(let j=0;j<20;j++){const q=j/20', 'i<=40;i++){const a=-Math.PI/2+i/40*Math.PI,row=[];for(let j=0;j<80;j++){const q=j/80')
  .replace('i<=12;i++){const a=-Math.PI/2+i/12*Math.PI,row=[];for(let j=0;j<24;j++){const th=j/24', 'i<=48;i++){const a=-Math.PI/2+i/48*Math.PI,row=[];for(let j=0;j<96;j++){const th=j/96');
(async () => {
  const js = fine(fs.readFileSync(path.join(__dirname, '../../Jeff/Resources/Avatar/jeffAvatar.js'), 'utf8'));
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 });
  await p.goto(`file://${__dirname}/render.html?${QUERY}`);
  await p.addScriptTag({ content: js });
  await p.evaluate(() => JAV.req());
  await p.waitForTimeout(900);
  await p.screenshot({ path: OUT });
  await b.close();
})();
