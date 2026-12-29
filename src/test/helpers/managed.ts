import type { MockCloud } from "../mock-cloud";
import {
  MOCK_MANAGED_PROJECT_ID,
  MOCK_MANAGED_TOKEN,
} from "../mock-cloud-managed";
import { configureHost } from "./host";
import { clearModuleDocuments, onlyOnMongo } from "./mongo";
import { apiModule, packageModule, writeProjectConfig } from "./project";
import {
  commitAll,
  git,
  newGitHubRepository,
  type TestRepository,
  WORK_BRANCH,
  writeFiles,
} from "./repository";

const MANAGED_MODULES = {
  mongodb: packageModule("@antelopejs/mongodb"),
  api: apiModule(5010),
};

/**
 * Runs the module of the test host as a Cloud development environment runs
 * it for the suite: with the token and the project the mock cloud limits to
 * each other. After the suite the module reads the options the harness
 * gave it again, and after each test what the suite stored is deleted. The
 * suite skips on PostgreSQL, where nothing deletes what it stored.
 */
export function withManagedConnection(): void {
  onlyOnMongo();
  before(() => {
    configureHost({
      managed: {
        token: MOCK_MANAGED_TOKEN,
        projectId: MOCK_MANAGED_PROJECT_ID,
      },
    });
  });
  afterEach(clearModuleDocuments);
  after(() => configureHost());
}

/**
 * Pushes a version to origin's `env/staging`, writes the managed project's
 * config, and seeds a Development + Staging + empty Production project.
 */
export async function stagingToEmptyProduction(
  cloud: MockCloud,
): Promise<TestRepository> {
  const repository = await newGitHubRepository();
  await writeFiles(repository.path, { "version.txt": "staging\n" });
  const staging = await commitAll(repository.path, "Version on staging");
  await git(
    repository.path,
    "push",
    "--quiet",
    "origin",
    WORK_BRANCH,
    `${staging}:refs/heads/env/staging`,
  );
  await writeProjectConfig(MANAGED_MODULES);
  cloud.setEnvironments(MOCK_MANAGED_PROJECT_ID, [
    { id: "env-development", name: "development", services: ["app"] },
    {
      id: "env-staging",
      name: "staging",
      branch: "env/staging",
      serving: { number: 1, commit: staging },
      services: ["app"],
    },
    {
      id: "env-production",
      name: "production",
      branch: "env/production",
      isProtected: true,
    },
  ]);
  return repository;
}
