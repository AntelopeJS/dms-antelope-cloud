import { resolve } from "node:path";
import { e2eConfig } from "@antelopejs/dms/e2e";
import { defineConfig } from "@playwright/test";
import { BACKEND_ENV, MOCK_CLOUD_ORIGIN } from "./stack.mjs";

Object.assign(process.env, BACKEND_ENV);

/**
 * The kit's suite, with the mock AntelopeJS Cloud API started before the
 * kit's global setup starts the run, whose backend inherits `BACKEND_ENV`.
 * `pnpm e2e` builds the mock first. Actions and navigations get
 * playwright-core's 30 s timeouts back, which Playwright Test turns off, so
 * a missing control fails its step instead of the 15 min test timeout. The
 * mock and the project repository are shared by every worker, so the suite
 * runs on one.
 */
export default defineConfig(e2eConfig(), {
  workers: 1,
  use: { actionTimeout: 30_000, navigationTimeout: 30_000 },
  webServer: {
    cwd: resolve(import.meta.dirname, ".."),
    command: `node dist-test/test/mock-cloud-cli.js --port ${new URL(MOCK_CLOUD_ORIGIN).port}`,
    url: `${MOCK_CLOUD_ORIGIN}/__mock/requests`,
    gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
  },
});
