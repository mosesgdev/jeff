// Flow b) on the web UI in headless Chromium, for comparison. A plain browser tab has no native browser pane
// (the pane's browser needs the Mac app), so there is nothing that can cover the menu here.
import { expect, test } from 'e2e';
import { pickSession, prefs, openSession } from './lib/jeff.ts';

test('b-web) Session offen: Bereich-Menü der Topbar ganz sichtbar und klickbar', { platforms: ['web'] }, async ({ app, screen, browser, agent }) => {
  const s = await pickSession();
  await app.open('/');
  await browser.evaluate(prefs, [s.id, null, 'top']);
  await browser.reload();
  await browser.evaluate(openSession, s.id);
  await expect(screen.getByRole('button', /^Zurück zu /)).toBeVisible({ timeout: 20_000 });
  await screen.getByRole('banner', 'Navigation').getByRole('button', { name: /Bereich wählen|immoautomation|Archisell|Impact Recycling|Jeff App|Persönlich/ }).first().tap();
  const menu = screen.getByRole('menu', 'Bereiche');
  const items = await menu.getByRole('menuitem').all();
  expect(items.length).toBeGreaterThan(1);
  for (const it of items) await expect(it).toBeVisible();
  await app.screenshot('b-web-menu');
  await agent.assert('Nimm einen Screenshot. Das Menü "Bereiche" ist offen und alle seine Einträge sind vollständig zu sehen, kein Eintrag ist verdeckt.');
  await items[items.length - 1].tap();
  await expect(menu).not.toBeVisible();
});
