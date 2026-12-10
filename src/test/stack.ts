import type { AntelopeCloudConfig } from "../config";

/** Where the DMS API of the backend test run listens. */
export const API_ORIGIN = "http://127.0.0.1:5119";

/** The token that lets the tests register the first owner (`DMS_SETUP_TOKEN`). */
export const SETUP_TOKEN = "antelope-cloud-test-setup-token";

/** Where the module under test expects AntelopeJS Cloud: the tests start a mock there. */
export const MOCK_CLOUD_PORT = 5198;

/** The MongoDB release the in-memory servers of the tests run. */
export const MONGO_BINARY_VERSION = "8.0.8";

/** How often the module under test reads an environment it promoted to. */
export const TEST_FOLLOW_INTERVAL_MS = 50;

/** How long the module under test follows an environment it promoted to, in milliseconds. */
export const TEST_FOLLOW_LIMIT_MS = 5_000;

/** The `secretKey` the module under test seals its tokens with. */
export const TEST_SECRET_KEY = "antelope-cloud-test-secret-key-0123456789";

/** The database the module under test writes to, in the in-memory MongoDB. */
export const TEST_DATABASE = "antelope-cloud-test";

/** Names the environment variable the harness sets to the in-memory MongoDB's URL. */
export const MONGO_URL_VARIABLE = "ANTELOPE_CLOUD_TEST_MONGO_URL";

/**
 * Names the environment variable that runs the module on PostgreSQL instead
 * of the in-memory MongoDB: the URL of an empty database the run may write
 * to. The suites that read or clear MongoDB directly, those on a connection
 * AntelopeJS Cloud manages among them, skip there.
 */
export const POSTGRES_URL_VARIABLE = "ANTELOPE_CLOUD_TEST_POSTGRES_URL";
/**
 * The variable through which the harness tells the tests where the module's
 * repository lives. The tests rebuild that folder for each test.
 */
export const TEST_REPOSITORY_VARIABLE = "ANTELOPE_CLOUD_TEST_REPOSITORY";

/**
 * The module's options the harness starts it with, beside the repository it
 * gives at setup: what a suite that starts the options parser again restores.
 */
export const TEST_MODULE_OPTIONS = {
  apiUrl: `http://127.0.0.1:${MOCK_CLOUD_PORT}`,
  secretKey: TEST_SECRET_KEY,
  promotionFollow: {
    intervalMs: TEST_FOLLOW_INTERVAL_MS,
    limitMs: TEST_FOLLOW_LIMIT_MS,
  },
} as const satisfies AntelopeCloudConfig;
