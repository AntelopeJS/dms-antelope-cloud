import assert from "node:assert/strict";
import { z } from "zod";
import { withMockCloud } from "../helpers/connection";
import { withManagedConnection } from "../helpers/managed";
import { postTo } from "../helpers/pages";
import {
  apiModule,
  packageModule,
  removeProjectConfig,
  writeProjectConfig,
} from "../helpers/project";
import {
  commitAll,
  git,
  newGitHubRepository,
  originBranch,
  type TestRepository,
  WORK_BRANCH,
  writeFiles,
} from "../helpers/repository";
import { MOCK_MANAGED_PROJECT_ID as PROJECT } from "../mock-cloud-managed";

const MODULES = {
  mongodb: packageModule("@antelopejs/mongodb"),
  api: apiModule(5010),
};

/** The one read of a plan, which AntelopeJS Cloud takes as a POST. */
const PLAN_READ = /\/resource-plan$/;

const refusalSchema = z.object({
  error: z.string(),
  message: z.string(),
  refusal: z.object({
    code: z.string(),
    environment: z.string(),
    lacks: z.array(z.string()),
    fix: z.object({ label: z.string(), to: z.string() }),
  }),
});

/** Every ref origin holds and every ref the work tree holds: what a promotion would write. */
async function gitState(repository: TestRepository): Promise<string[]> {
  return [
    await git(repository.path, "ls-remote", "origin"),
    await git(repository.path, "for-each-ref"),
    await git(repository.path, "status", "--porcelain"),
  ];
}

describe("Promotion of Staging's version to a Production of a managed project that cannot start", () => {
  const cloud = withMockCloud();
  withManagedConnection();
  let repository: TestRepository;

  beforeEach(async () => {
    repository = await newGitHubRepository();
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
    await writeProjectConfig(MODULES);
    cloud().setEnvironments(PROJECT, [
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
  });
  afterEach(removeProjectConfig);

  it("refuses before any write, names what Production lacks and points at First-run setup", async () => {
    const before = await gitState(repository);

    const refused = await postTo(
      "environments",
      "/promote?environment=env-staging",
    );

    assert.equal(refused.status, 409);
    const { error, message, refusal } = refusalSchema.parse(
      await refused.json(),
    );
    assert.equal(error, "environment_incomplete");
    assert.match(
      message,
      /Production cannot start yet: it lacks its app and its MongoDB 8\.0\..*First-run setup/s,
    );
    assert.equal(refusal.code, "environment_incomplete");
    assert.equal(refusal.environment, "production");
    assert.deepEqual(refusal.lacks.slice(0, 2), ["its app", "its MongoDB 8.0"]);
    assert.equal(refusal.fix.label, "First-run setup");
    assert.deepEqual(await gitState(repository), before);
    assert.equal(await originBranch(repository.path, "env/production"), null);
    assert.deepEqual(
      cloud().requests.filter(
        (request) => !request.startsWith("GET ") && !PLAN_READ.test(request),
      ),
      [],
    );
  });

  it("promotes once First-run setup filled Production", async () => {
    const applied = await postTo("setup", "/apply");
    assert.equal(applied.status, 200);

    const promoted = await postTo(
      "environments",
      "/promote?environment=env-staging",
    );

    assert.equal(promoted.status, 202);
    assert.notEqual(
      await originBranch(repository.path, "env/production"),
      null,
    );
  });
});
