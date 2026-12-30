import { execSync } from 'child_process';
import { defineConfig, devices } from '@playwright/test';
import { BASE_URL, COLLAB_PORT, DATABASE_URL, ENCRYPTION_KEY_HEX, MM_URL, PORT } from './e2e/helpers/constants';

// Build the throw-away schema once (the main process; workers inherit the flag through the environment).
if (!process.env.PW_E2E_DB_PREPARED) {
  execSync('npx prisma db push --force-reset --skip-generate --accept-data-loss', {
    env: { ...process.env, DATABASE_URL }, stdio: 'ignore',
  });
  process.env.PW_E2E_DB_PREPARED = '1';
}

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  // One shared database: specs run one after another and reset the tables they use.
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL: BASE_URL,
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    actionTimeout: 15_000,
    navigationTimeout: 45_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } }, testIgnore: /.*\.mobile\.spec\.ts/ },
    { name: 'mobile', use: { ...devices['Pixel 5'] }, testMatch: /.*\.mobile\.spec\.ts/ },
  ],
  webServer: {
    // a leftover dev cache (.next/dev) can make the server spin for minutes, so every run starts with a clean one
    command: `rm -rf .next/dev && npx next dev -p ${PORT}`,
    url: `${BASE_URL}/login`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    env: {
      DATABASE_URL,
      SESSION_SECRET: 'e2e-session-secret-at-least-32-characters-long',
      // tests change settings and block lists directly in the DB, so the server must not remember them for long
      SECURITY_CACHE_TTL_MS: '200',
      // the look over the in-house app logins (docs/40) comes round every 2 seconds instead of every minute
      SSO_JOB_INTERVAL_MS: '2000',
      // the tests play the part of one reverse proxy that appends the client address
      TRUSTED_PROXY_COUNT: '1',
      // the specs run through hundreds of requests a minute as one user; only the guest account, used by the security specs, is held to the budgets
      API_BUDGET_EXEMPT_USER_IDS: 'u_admin,u_admin2,u_sato,u_suzuki,u_yamada,u_tanaka,u_keiri',
      ENCRYPTION_KEY_HEX,
      ENCRYPTION_KEY_VERSION: 'v1',
      NEXT_PUBLIC_APP_URL: BASE_URL,
      MATTERMOST_BASE_URL: MM_URL,
      MATTERMOST_BOT_TOKEN: 'e2e-bot-token',
      // the meaning search talks to a fake embedding service (see e2e/helpers/mattermost-mock.ts)
      // the route search talks to a fake Google Routes service (same stand-in server)
      MAPS_API_URL: `${MM_URL}/maps`,
      // the free route search (OpenStreetMap) talks to fakes as well
      GSI_URL: `${MM_URL}/gsi`,
      NOMINATIM_URL: `${MM_URL}/nominatim`,
      OSRM_URL: `${MM_URL}/osrm`,
      // freee: the authorization screen and the API are a fake too
      FREEE_AUTH_URL: `${MM_URL}/freee-auth`,
      FREEE_API_URL: `${MM_URL}/freee-api`,
      EMBEDDING_API_URL: `${MM_URL}/v1`,
      EMBEDDING_MODEL: 'e2e-concepts',
      CRON_SECRET: 'e2e-cron-secret-0123456789',
      // The specs trigger sweeps, lockouts and other critical events. Never let the test server send
      // real notification mail (the notification API tests mock sendNotificationEmail instead).
      NOTIFY_DISABLED: '1',
      NOTIFY_SMTP_HOST: '',
      NOTIFY_SMTP_PORT: '',
      NOTIFY_SMTP_SECURE: '',
      NOTIFY_SMTP_USER: '',
      NOTIFY_SMTP_PASS: '',
      NOTIFY_FROM_EMAIL: '',
      NOTIFY_ADMIN_EMAIL: '',
      // the API clients of the specs introduce themselves as "Playwright/…" and the browsers that specs open by hand as
      // "HeadlessChrome"; the bot specs send their own User-Agent
      BOT_ALLOW_UA: 'Playwright/,HeadlessChrome',
      GOOGLE_CLIENT_ID: 'e2e-client.apps.googleusercontent.com',
      GOOGLE_CLIENT_SECRET: 'e2e-secret',
      NEXT_TELEMETRY_DISABLED: '1',
      // shared drafts are edited together through the collaboration server; the test server runs its own on a port of its own
      COLLAB_PORT: String(COLLAB_PORT),
      NEXT_PUBLIC_COLLAB_WS_URL: `ws://localhost:${COLLAB_PORT}`,
    },
  },
});
