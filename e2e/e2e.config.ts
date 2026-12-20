// e2e pilot (Dec 2026): e2e.com's runner against Jeff's real Electron app and its web UI. Separate from the
// existing tests (pnpm test, test:web, test:app); see e2e/README.md.
// - electron: the real app/main.cjs through harness/main.cjs (hidden windows, own profile, never Alex's Jeff).
// - web: the same web UI in headless Chromium, read-only through harness/readonly-proxy.mjs.
// Both talk to the Jeff server at JEFF_URL (default http://127.0.0.1:4410, the tunnel to mini1).
// Agent steps run on Claude Code over ACP with its existing login: no model key, no new secret.
import type { E2EConfig } from 'e2e';
import { electron } from '@e2e-dev/electron';
import { web } from '@e2e-dev/web';
import { claudeCode } from '@e2e-dev/acp';

const JEFF_URL = process.env.JEFF_URL ?? 'http://127.0.0.1:4410';

export default {
  tests: 'tests/**/*.e2e.ts',
  // The app shares one OS clipboard and the browser panes are heavy: one test at a time.
  workers: 1,
  timeout: 180_000,
  launchTimeout: 90_000,
  assertionTimeout: 10_000,
  targets: [
    {
      name: 'electron',
      engine: electron({ env: { JEFF_URL, JEFF_E2E_APP_DIR: process.env.JEFF_E2E_APP_DIR ?? '', JEFF_E2E_SIZE: process.env.JEFF_E2E_SIZE ?? '' } }),
      app: { appPath: 'harness/main.cjs', launchArguments: ['--lang=de-DE', '--use-mock-keychain'] },
    },
    {
      name: 'web',
      engine: web({ viewport: { width: 1440, height: 900 } }),
      // Through harness/readonly-proxy.mjs: GET only, no WebSockets, so nothing reaches Alex's live data.
      app: {
        url: 'http://127.0.0.1:0',
        command: { executable: 'node', args: ['harness/readonly-proxy.mjs'], env: { PORT: '{port}', UPSTREAM: JEFF_URL }, log: '.e2e/logs/proxy.log' },
      },
    },
  ],
  agents: { default: { executor: claudeCode({ model: process.env.E2E_MODEL ?? 'sonnet' }) } },
} satisfies E2EConfig;
