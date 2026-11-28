import { createRequire } from "node:module";
import { join } from "node:path";
import type { AntelopeCloudConfig } from "../../config";
import {
  MOCK_MANAGED_PROJECT_ID,
  MOCK_MANAGED_TOKEN,
} from "../mock-cloud-managed";
import {
  MOCK_CLOUD_PORT,
  TEST_FOLLOW_INTERVAL_MS,
  TEST_FOLLOW_LIMIT_MS,
  TEST_REPOSITORY_VARIABLE,
  TEST_SECRET_KEY,
} from "../stack";
import { clearModuleDocuments } from "./mongo";

/** The options parser of the module the test host runs. */
interface HostConfig {
  configureCloudModule(config: AntelopeCloudConfig): boolean;
}

function isHostConfig(value: unknown): value is HostConfig {
  return (
    typeof value === "object" &&
    value !== null &&
    "configureCloudModule" in value &&
    typeof value.configureCloudModule === "function"
  );
}

/**
 * The options parser of the module the test host runs, loaded from `dist/` as
 * the host loads it: the copy compiled with the tests is another one, which
 * no route reads.
 */
function loadHostConfig(): HostConfig {
  const loaded: unknown = createRequire(join(process.cwd(), "package.json"))(
    "./dist/config.js",
  );
  if (!isHostConfig(loaded)) {
    throw new Error("dist/config.js does not export configureCloudModule");
  }
  return loaded;
}

function options(managed?: {
  token: string;
  projectId: string;
}): AntelopeCloudConfig {
  return {
    apiUrl: `http://127.0.0.1:${MOCK_CLOUD_PORT}`,
    secretKey: TEST_SECRET_KEY,
    repositoryPath: process.env[TEST_REPOSITORY_VARIABLE],
    promotionFollow: {
      intervalMs: TEST_FOLLOW_INTERVAL_MS,
      limitMs: TEST_FOLLOW_LIMIT_MS,
    },
    managed,
  };
}

/**
 * Runs the module of the test host as a Cloud development environment runs
 * it for the suite: with the token and the project the mock cloud limits to
 * each other. After the suite the module reads the options the harness
 * gave it again, and after each test what the suite stored is deleted.
 */
export function withManagedConnection(): void {
  const host = loadHostConfig();
  before(() => {
    host.configureCloudModule(
      options({
        token: MOCK_MANAGED_TOKEN,
        projectId: MOCK_MANAGED_PROJECT_ID,
      }),
    );
  });
  afterEach(clearModuleDocuments);
  after(() => {
    host.configureCloudModule(options());
  });
}
