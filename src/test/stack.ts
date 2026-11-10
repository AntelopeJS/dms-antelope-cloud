/** Where the DMS API of the backend test run listens. */
export const API_ORIGIN = "http://127.0.0.1:5119";

/** The token that lets the tests register the first owner (`DMS_SETUP_TOKEN`). */
export const SETUP_TOKEN = "antelope-cloud-test-setup-token";

/** Where the module under test expects Antelope Cloud: the tests start a mock there. */
export const MOCK_CLOUD_PORT = 5198;

/** The MongoDB release the in-memory servers of the tests run. */
export const MONGO_BINARY_VERSION = "8.0.8";
