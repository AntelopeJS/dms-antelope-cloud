import { tmpdir } from "node:os";
import { join } from "node:path";

/** Where the mock AntelopeJS Cloud API of the e2e run listens. */
export const MOCK_CLOUD_ORIGIN = "http://127.0.0.1:4010";

/**
 * The project repository the playground publishes during the e2e run. A
 * journey that publishes rebuilds it, with a bare `origin` next to it.
 */
export const E2E_PROJECT = join(tmpdir(), "antelope-cloud-e2e", "project");

/**
 * What the run's backend reads beside what `dms-control` sets: the mock cloud
 * API, the project repository, and git without the machine's configuration.
 */
export const BACKEND_ENV = {
  ANTELOPE_CLOUD_API_URL: MOCK_CLOUD_ORIGIN,
  ANTELOPE_CLOUD_REPOSITORY: E2E_PROJECT,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};
