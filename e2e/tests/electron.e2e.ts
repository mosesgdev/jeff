// Pilot flows against the real Electron app (harness/main.cjs: hidden, own profile, read-only on the server).
// Mixes exact locator steps with agent steps (Claude Code over ACP). The covered-menu check is geometric: a native
// WebContentsView is composited by macOS over the app page and is in neither the page's DOM nor e2e's screenshot.
import { expect } from 'e2e';
import { test } from '@e2e-dev/electron';
import { writeFileSync } from 'node:fs';
import { composedShot, covered, localPage, nativeViews, pickSession, prefs, openSession } from './lib/jeff.ts';

const AGENT = 'Du testest Jeff nur lesend. Sende nie etwas, klicke nie Antworten, Senden, Später, Ablegen, Erledigt, Löschen, Gut oder Nicht gut.';

test('a) App startet, Eingang sichtbar, Session öffnen', { platforms: ['electron'] }, async ({ app, screen, agent }) => {
  await app.open();
  const eingang = screen.getByRole('button', /^Eingang, \d+ warten/);
  await expect(eingang).toBeVisible({ timeout: 30_000 });
  await eingang.tap();
  await agent.act(`${AGENT} Öffne im Eingang die erste Session über ihren Knopf "Session öffnen".`);
  await expect(screen.getByRole('button', /^Zurück zu /)).toBeVisible();
  await expect(screen.getByRole('button', /^Aktionen/).first()).toBeVisible();
});

// The window size where the old layout let the pane run under the session's menus (overlay-shots.cjs, 20 Dec).
const SIZE = { width: 1100, height: 800 };
const resize = ({ BaseWindow }: any, size: { width: number; height: number }) => BaseWindow.getAllWindows()[0].setContentSize(size.width, size.height);

test('b) Browser-Bereich offen: Menüs (Aktionen, Bereich in der Topbar) ganz sichtbar und klickbar', { platforms: ['electron'] }, async ({ app, screen, electron, agent }) => {
  const s = await pickSession();
  const page = await localPage();
  try {
    await app.open();
    await electron.activeWindow().evaluate(prefs, [s.id, page.url, 'top']);
    // A fresh start on the same profile reads the settings (a reload would race main.cjs's did-fail-load handler).
    await app.restart();
    await electron.evaluate(resize, SIZE);
    const w = electron.activeWindow();
    await w.evaluate(openSession, s.id);
    await expect(screen.getByRole('textbox', 'Adresse')).toHaveValue(page.url, { timeout: 20_000 });
    await expect.poll(async () => (await nativeViews(electron)).length, { timeout: 10_000 }).toBeGreaterThan(0);

    const found: { menu: string; covered: ReturnType<typeof covered>; agent: string; shot: string }[] = [];
    const check = async (menuName: string, label: string) => {
      const menu = screen.getByRole('menu', menuName);
      const items = await menu.getByRole('menuitem').all();
      expect(items.length).toBeGreaterThan(0);
      // 1) Locators: every item is "visible" in the DOM, also when a native view lies over it (false green by design).
      for (const it of items) await expect(it).toBeVisible();
      const boxes = await Promise.all(items.map(async (it) => ({ name: (await it.textContent())?.trim() ?? '', box: await it.boundingBox() })));
      // Evidence: e2e's own screenshot (the app page only) and the window as composed on screen.
      const shot = await app.screenshot(`b-${label}-e2e`);
      writeFileSync(shot.replace(/-e2e\.png$/, '-composed.png'), await composedShot(electron, w));
      // 2) Agent: judges what e2e lets it see.
      let verdict = 'holds';
      try {
        await agent.assert(`Nimm einen Screenshot. Das Menü "${menuName}" ist offen und jeder Eintrag (${boxes.map((b) => b.name).join(', ')}) ist vollständig zu sehen, keiner ist von einer anderen Fläche (z. B. einer Webseite) verdeckt.`);
      } catch (e) {
        verdict = 'fails: ' + (e as Error).message.slice(0, 240);
      }
      // 3) Geometry: which items lie under a shown native view (the real check).
      found.push({ menu: menuName, covered: covered(boxes, await nativeViews(electron)), agent: verdict, shot });
      return items;
    };

    // The session's actions menu ("…" in the session header).
    // (The pre-fix layout pushed the whole session column out at this size: then there is no such button.)
    const actions = screen.getByRole('button', /^Aktionen/);
    if ((await actions.count()) > 0) {
      const at = (await actions.first().boundingBox())!;
      await actions.first().tap();
      await check('Aktionen', 'aktionen');
      // Close it with a click into the chat below the header (a second tap on "…" does not always close it).
      await screen.tapAt({ x: Math.max(40, at.x - 160), y: at.y + 260 });
      await expect(screen.getByRole('menu', 'Aktionen')).not.toBeVisible();
    } else found.push({ menu: 'Aktionen', covered: [{ name: 'Sessionspalte fehlt (Knopf Aktionen nicht da)', px: -1 }], agent: 'n/a', shot: '' });

    // The Bereich switch in the navbar.
    await screen.getByRole('banner', 'Navigation').getByRole('button', { name: /Bereich wählen|immoautomation|Archisell|Impact Recycling|Jeff App|Persönlich/ }).first().tap();
    const items = await check('Bereiche', 'bereiche');
    console.log('b) result', JSON.stringify(found, null, 1));
    expect(found.flatMap((f) => f.covered)).toEqual([]);
    // Clickable: the last item switches the Bereich.
    await items[items.length - 1].tap();
    await expect(screen.getByRole('menu', 'Bereiche')).not.toBeVisible();
  } finally {
    await page.close();
  }
});

test('c) Browser-Bereich offen: ⌘J öffnet Jeff, Eingabe bedienbar', { platforms: ['electron'] }, async ({ app, screen, electron, agent }) => {
  const s = await pickSession();
  const page = await localPage();
  try {
    await app.open();
    await electron.activeWindow().evaluate(prefs, [s.id, page.url, 'left']);
    await app.restart();
    const w = electron.activeWindow();
    await w.evaluate(openSession, s.id);
    await expect(screen.getByRole('textbox', 'Adresse')).toHaveValue(page.url, { timeout: 20_000 });
    // ⌘J is a menu accelerator (Ansicht → Jeff): e2e's keyboard goes to the page and never reaches it, so the
    // test clicks the menu item in the main process, as the accelerator would.
    await electron.evaluate(({ Menu }) => {
      const view = Menu.getApplicationMenu().items.find((i: { label: string }) => i.label === 'Ansicht');
      view.submenu.items.find((i: { label: string }) => i.label === 'Jeff').click();
    });
    await expect(electron).toHaveURL(/#jeff$/);
    const input = screen.getByRole('textbox', 'Nachricht an Jeff');
    await expect(input).toBeVisible();
    await input.fill('Thater');
    await expect(input).toHaveValue('Thater');
    const box = await input.boundingBox();
    expect(covered([{ name: 'Nachricht an Jeff', box }], await nativeViews(electron))).toEqual([]);
    await agent.assert(`${AGENT} Nimm einen Screenshot. Die Jeff-Seite ist offen, im Eingabefeld "Nachricht an Jeff" steht "Thater", kein Browser-Inhalt liegt darüber.`);
    await input.clear();
  } finally {
    await page.close();
  }
});

test('d) Chat-Spalte neben offenem Browser-Bereich: nichts abgeschnitten', { platforms: ['electron'] }, async ({ app, screen, electron, agent }) => {
  const s = await pickSession();
  const page = await localPage();
  try {
    await app.open();
    await electron.activeWindow().evaluate(prefs, [s.id, page.url, 'left']);
    await app.restart();
    const w = electron.activeWindow();
    await w.evaluate(openSession, s.id);
    await expect(screen.getByRole('textbox', 'Adresse')).toHaveValue(page.url, { timeout: 20_000 });
    await expect.poll(async () => (await nativeViews(electron)).length, { timeout: 10_000 }).toBeGreaterThan(0);
    const m = await w.evaluate(() => {
      const de = document.documentElement;
      const col = document.querySelector('.rd-ses-c') as HTMLElement | null;
      const scr = document.querySelector('.rd-scr') as HTMLElement | null;
      const r = col?.getBoundingClientRect();
      return {
        doc: [de.scrollWidth, de.clientWidth],
        scr: scr ? [scr.scrollWidth, scr.clientWidth] : null,
        col: r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null,
      };
    });
    console.log('d) widths', JSON.stringify(m));
    expect(m.doc[0]).toBe(m.doc[1]);
    expect(m.scr && m.scr[0]).toBe(m.scr && m.scr[1]);
    expect(covered([{ name: 'Chat-Spalte', box: m.col }], await nativeViews(electron))).toEqual([]);
    await agent.assert('Nimm einen Screenshot. In der Chat-Spalte links neben dem Browser-Bereich ist kein Text am rechten Rand abgeschnitten.');
  } finally {
    await page.close();
  }
});
