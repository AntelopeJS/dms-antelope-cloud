import { tmpdir } from "node:os";
import { join } from "node:path";

/** Where the mock AntelopeJS Cloud API of the e2e run listens. */
export const MOCK_CLOUD_ORIGIN = "http://127.0.0.1:4010";

/** The in-memory MongoDB of the e2e run. */
export const MONGO_PORT = 27118;

/** The playground backend, on the port `playground/antelope.config.ts` sets. */
export const API_ORIGIN = "http://127.0.0.1:5010";

/** The dashboard `ajs dms dev` serves, at the playground's client URL. */
export const DASHBOARD_ORIGIN = "http://localhost:3001";

/** The token that lets the e2e run register the first owner (`DMS_SETUP_TOKEN`). */
export const SETUP_TOKEN = "antelope-cloud-e2e-setup-token";

/**
 * The project repository the playground publishes during the e2e run. The
 * publishing test rebuilds it, with a bare `origin` next to it.
 */
export const E2E_PROJECT = join(tmpdir(), "antelope-cloud-e2e", "project");
