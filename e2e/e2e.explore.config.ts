// e2e explore / bug bash for Jeff (see README.md "Explore"). Spreads e2e.config.ts and adds:
// - web targets at 1600, 1100 and phone width behind harness/readonly-proxy.mjs (GET only, no WebSockets);
// - the electron target, read-only through harness/main.cjs, at JEFF_E2E_SIZE (default 1440x920);
// - explorer personas with the budgets an exploration step needs and the limits of this setup as context.
import type { E2EConfig } from 'e2e';
import { web } from '@e2e-dev/web';
import { claudeCode } from '@e2e-dev/acp';
import base from './e2e.config.ts';

const shared: E2EConfig = base;
const JEFF_URL = process.env.JEFF_URL ?? 'http://127.0.0.1:4410';
const proxy = {
  url: 'http://127.0.0.1:0',
  command: { executable: 'node', args: ['harness/readonly-proxy.mjs'], env: { PORT: '{port}', UPSTREAM: JEFF_URL }, log: '.e2e/logs/proxy.log' },
};
const webAt = (name: string, width: number, height: number) => ({ name, engine: web({ viewport: { width, height } }), app: proxy });

const context =
  'This is Jeff, Alex\'s personal work app (German UI) on live data, opened read-only: the test setup refuses every write to the server. ' +
  'Never send anything (no chat messages, mails, WhatsApp, Buzz, no "Senden", "Antworten" or Enter in a message field), never close, archive, mark done, delete or reopen a session ("Erledigt", "Ablegen", "Später", "Löschen", "Wieder öffnen"), never rate ("Gut", "Nicht gut"), never save settings. Typing into a field without sending is fine. ' +
  'Not bugs: a failed save or send, a "nicht erreichbar"/offline notice for Hermes or the terminal, or missing live updates (the setup blocks writes and WebSockets); links that open outside the app do nothing here; accessible text splits around inline elements, judge copy by the screenshot. ' +
  'In the Mac app (electron) a browser page inside the app is a separate native layer: it is listed as its own window/tab, and screenshots of the app window do not show it.';
const model = process.env.E2E_MODEL ?? 'sonnet';
const persona = { executor: claudeCode({ model }), maxSteps: 40, maxModelCalls: 40, context };
const DESIGNER = 'You are a demanding product designer. On every screen check clipped or truncated text, overlapping layers, controls that cannot be reached or clicked, and navigation that leads nowhere; open every menu, popover and side panel you see.';

export default {
  ...shared,
  tests: [...[shared.tests ?? 'tests/**/*.e2e.ts'].flat(), 'tests/bugbash/**/*.e2e.ts'],
  retries: 0,
  targets: [
    ...shared.targets.filter((t) => t.name === 'electron'),
    webAt('web-1600', 1600, 1000),
    webAt('web-1100', 1100, 800),
    webAt('web-phone', 390, 844),
  ],
  agents: {
    default: persona,
    designer: { ...persona, executor: claudeCode({ model, system: DESIGNER, name: 'claude-code designer' }) },
  },
} satisfies E2EConfig;
