import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import {
  API_ORIGIN,
  DASHBOARD_ORIGIN,
  E2E_PROJECT,
  MOCK_CLOUD_ORIGIN,
  MONGO_PORT,
  SETUP_TOKEN,
} from "./stack";

const STARTUP_TIMEOUT_MS = 300_000;
const STOP = { signal: "SIGTERM", timeout: 10_000 } as const;
const ROOT = resolve(__dirname, "..");

/**
 * Runs the playground against a mock AntelopeJS Cloud and an in-memory MongoDB.
 * `pnpm e2e` builds the module and the test servers first.
 */
export default defineConfig({
  testDir: ".",
  globalSetup: "./warm-up.ts",
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]]
    : "list",
  use: { baseURL: DASHBOARD_ORIGIN, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: devices["Desktop Chrome"] }],
  webServer: [
    {
      cwd: ROOT,
      command: `node dist-test/test/mock-cloud-cli.js --port ${new URL(MOCK_CLOUD_ORIGIN).port}`,
      url: `${MOCK_CLOUD_ORIGIN}/__mock/requests`,
      gracefulShutdown: STOP,
    },
    {
      cwd: ROOT,
      command: `node dist-test/test/mongo-cli.js --port ${MONGO_PORT}`,
      port: MONGO_PORT,
      timeout: STARTUP_TIMEOUT_MS,
      gracefulShutdown: STOP,
    },
    {
      cwd: ROOT,
      command: "pnpm exec ajs project run -p playground",
      url: `${API_ORIGIN}/api/onboarding/informations`,
      timeout: STARTUP_TIMEOUT_MS,
      gracefulShutdown: STOP,
      env: {
        MONGODB_URL: `mongodb://127.0.0.1:${MONGO_PORT}`,
        MONGODB_DATABASE: "antelope_cloud_e2e",
        ANTELOPE_CLOUD_API_URL: MOCK_CLOUD_ORIGIN,
        ANTELOPE_CLOUD_REPOSITORY: E2E_PROJECT,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        DMS_SETUP_TOKEN: SETUP_TOKEN,
      },
    },
    {
      cwd: ROOT,
      command: `pnpm frontend:dev -b ${API_ORIGIN}`,
      url: DASHBOARD_ORIGIN.replace("localhost", "127.0.0.1"),
      timeout: STARTUP_TIMEOUT_MS,
      gracefulShutdown: STOP,
    },
  ],
});
