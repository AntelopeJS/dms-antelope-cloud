import { createRequire } from "node:module";
import { join } from "node:path";
import type { AntelopeCloudConfig } from "../../config";
import {
  MOCK_MANAGED_PROJECT_ID,
  MOCK_MANAGED_TOKEN,
} from "../mock-cloud-managed";
import { TEST_MODULE_OPTIONS, TEST_REPOSITORY_VARIABLE } from "../stack";
import { clearModuleDocuments, onlyOnMongo } from "./mongo";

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
    ...TEST_MODULE_OPTIONS,
    repositoryPath: process.env[TEST_REPOSITORY_VARIABLE],
    managed,
  };
}

/**
 * Runs the module of the test host as a Cloud development environment runs
 * it for the suite: with the token and the project the mock cloud limits to
 * each other. After the suite the module reads the options the harness
 * gave it again, and after each test what the suite stored is deleted. The
 * suite skips on PostgreSQL, where nothing deletes what it stored.
 */
export function withManagedConnection(): void {
  const host = loadHostConfig();
  onlyOnMongo();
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
