import { web } from '@e2e-dev/web';
import type { E2EConfig } from 'e2e';

const externalUrl = process.env.E2E_BASE_URL;
const localUrl = 'http://localhost:3310';

export default {
  tests: 'e2e/**/*.e2e.ts',
  targets: [
    {
      name: 'chromium',
      engine: web(),
      app: externalUrl
        ? { url: externalUrl }
        : {
            url: localUrl,
            command: {
              executable: 'pnpm',
              args: ['dev', '--port', '3310', '--strictPort'],
              reuseExisting: true,
              startupTimeout: 120_000,
              log: '.e2e/logs/app.log',
            },
          },
    },
  ],
} satisfies E2EConfig;
