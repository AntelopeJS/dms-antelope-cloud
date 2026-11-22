/** Where the DMS API of the backend test run listens. */
export const API_ORIGIN = "http://127.0.0.1:5119";

/** The token that lets the tests register the first owner (`DMS_SETUP_TOKEN`). */
export const SETUP_TOKEN = "antelope-cloud-test-setup-token";

/**
 * Names the environment variable the harness sets to the origin where the
 * module under test expects AntelopeJS Cloud, on a port free at setup: the
 * tests start a mock there.
 */
export const MOCK_CLOUD_ORIGIN_VARIABLE = "ANTELOPE_CLOUD_TEST_MOCK_ORIGIN";

/** The MongoDB release the in-memory servers of the tests run. */
export const MONGO_BINARY_VERSION = "8.0.8";

/** How often the module under test reads an environment it promoted to. */
export const TEST_FOLLOW_INTERVAL_MS = 50;

/** The `secretKey` the module under test seals its tokens with. */
export const TEST_SECRET_KEY = "antelope-cloud-test-secret-key-0123456789";

/** The database the module under test writes to, in the in-memory MongoDB. */
export const TEST_DATABASE = "antelope-cloud-test";

/** Names the environment variable the harness sets to the in-memory MongoDB's URL. */
export const MONGO_URL_VARIABLE = "ANTELOPE_CLOUD_TEST_MONGO_URL";
/**
 * The variable through which the harness tells the tests where the module's
 * repository lives. The tests rebuild that folder for each test.
 */
export const TEST_REPOSITORY_VARIABLE = "ANTELOPE_CLOUD_TEST_REPOSITORY";
