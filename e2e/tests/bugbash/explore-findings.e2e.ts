// Regression tests for findings of the e2e explore / bug bash of 20 Dec 2026 (see README.md "Explore"). Both were red
// on the reported defect and turned green with the fix (Eingang row fits beside the open rail; htmlToText decodes all
// entities), so they dropped the bugbash tag and run with the normal suite.
import { describe, expect, test } from 'e2e';
import { htmlToText } from '../../../server/mail/parse.ts';

describe('bug bash 20 Dec', () => {
  // explore web-1100: "Sidebar overlaps main content; right cards cut off at narrow width" (rail open, the default).
  test('1100 px, Leiste offen: Eingang beginnt rechts der Leiste und endet im Fenster', { platforms: ['web'] }, async ({ app, screen, browser }) => {
    await browser.setViewport({ width: 1100, height: 800 });
    await app.open('/');
    const nav = screen.getByRole('navigation', 'Navigation');
    await expect(nav).toBeVisible({ timeout: 20_000 });
    const heading = screen.getByRole('heading', /^Guten (Morgen|Tag|Abend)/);
    await expect(heading).toBeVisible();
    const n = (await nav.boundingBox())!;
    const h = (await heading.boundingBox())!;
    const overflow = await browser.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth, Math.max(...[...document.querySelectorAll('article')].map((a) => Math.round(a.getBoundingClientRect().right)))]);
    console.log('rail right', Math.round(n.x + n.width), 'heading left', Math.round(h.x), 'widest card right', overflow[2]);
    expect(h.x).toBeGreaterThanOrEqual(n.x + n.width);
    expect(overflow[2]).toBeLessThanOrEqual(1100);
  });

  // explore web-1100: '"Nur Text zeigen" shows raw HTML entities like &ouml;' — server/mail/parse.ts htmlToText
  // decoded only &nbsp; &amp; &lt; &gt; &quot; &#39;.
  test('Nur-Text einer HTML-Mail dekodiert Umlaut- und Zahl-Entities', { platforms: ['web'] }, () => {
    expect(htmlToText('<p>Mitteilungen er&ouml;ffnen M&ouml;glichkeiten f&uuml;r &#252;ber &#x00e4; Stra&szlig;e</p>')).toBe('Mitteilungen eröffnen Möglichkeiten für über ä Straße');
  });
});
