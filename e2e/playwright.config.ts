import { defineConfig, devices } from "@playwright/test";

/**
 * Test end-to-end di Brigata.
 *
 * - `E2E_BASE_URL` (default http://127.0.0.1:8000): il backend deve servire il build del frontend.
 * - Due progetti: desktop Chromium e smartphone (Pixel 7: viewport, user agent e touch).
 * - Il service worker della PWA è bloccato: i test verificano il comportamento dell'app verso il
 *   server (errori di rete, offline), non la cache dell'app shell.
 * - `E2E_CHROMIUM_PATH` (facoltativo): percorso di un Chromium di sistema da usare al posto del
 *   browser scaricato da Playwright (utile dove `npx playwright install` non è possibile, es.
 *   `/snap/bin/chromium`). Se non è impostata, il comportamento è quello predefinito.
 */
const baseURL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:8000";
const executablePath = process.env.E2E_CHROMIUM_PATH;

export default defineConfig({
  testDir: "./tests",
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  outputDir: "test-results",
  use: {
    baseURL,
    locale: "it-IT",
    timezoneId: "Europe/Rome",
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    ...(executablePath ? { launchOptions: { executablePath, args: ["--no-sandbox"] } } : {}),
  },
  projects: [
    {
      name: "desktop-chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 800 } },
      testIgnore: /.*\.mobile\.spec\.ts/,
    },
    {
      name: "mobile-pixel7",
      use: { ...devices["Pixel 7"] },
      testIgnore: /.*\.desktop\.spec\.ts/,
    },
  ],
});
