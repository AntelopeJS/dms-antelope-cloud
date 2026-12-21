import assert from "node:assert/strict";
import { withMockCloud } from "../helpers/connection";
import { withManagedConnection } from "../helpers/managed";
import { lacksOnThePlan } from "../helpers/managed-production";
import { postTo } from "../helpers/pages";
import {
  apiModule,
  packageModule,
  removeProjectConfig,
  writeProjectConfig,
} from "../helpers/project";
import {
  PUBLISH_REQUEST,
  requestPublish,
  waitForJob,
} from "../helpers/publishing";
import {
  git,
  newGitHubRepository,
  originBranch,
  type TestRepository,
  writeFiles,
} from "../helpers/repository";
import { MOCK_MANAGED_PROJECT_ID as PROJECT } from "../mock-cloud-managed";
import { DEFAULT_CATALOG } from "../mock-cloud-resources";

const PRODUCTION = { ...PUBLISH_REQUEST, environment: "production" };

const MODULES = {
  mongodb: packageModule("@antelopejs/mongodb"),
  api: apiModule(5010),
};

/** Every ref origin holds and every ref the work tree holds: what a publish would write. */
async function gitState(repository: TestRepository): Promise<string[]> {
  return [
    await git(repository.path, "ls-remote", "origin"),
    await git(repository.path, "for-each-ref"),
    await git(repository.path, "status", "--porcelain"),
  ];
}

describe("Publish of a DMS in a development environment to a Production that cannot start", () => {
  const cloud = withMockCloud();
  withManagedConnection();
  let repository: TestRepository;

  beforeEach(async () => {
    repository = await newGitHubRepository();
    await writeFiles(repository.path, { "pages/quotes.ts": "quotes\n" });
    await writeProjectConfig(MODULES);
    cloud().setEnvironments(PROJECT, [
      { id: "env-development", name: "development", services: ["app"] },
      {
        id: "env-production",
        name: "production",
        branch: "env/production",
        isProtected: true,
      },
    ]);
  });
  afterEach(removeProjectConfig);

  it("refuses before any git write, names what Production lacks and points at First-run setup", async () => {
    const before = await gitState(repository);

    const refused = await requestPublish(PRODUCTION);

    assert.equal(refused.status, 409);
    assert.equal(refused.refusal?.code, "environment_incomplete");
    assert.match(
      refused.refusal?.message ?? "",
      /Production cannot start yet: it lacks its app and its MongoDB 8\.0\..*First-run setup/s,
    );
    assert.deepEqual(await gitState(repository), before);
    assert.equal(await originBranch(repository.path, "env/production"), null);
  });

  it("counts the variables Production lacks instead of naming each one", async () => {
    await writeProjectConfig(
      { ...MODULES, "auth-jwt": packageModule("@antelopejs/auth-jwt") },
      {
        MONGODB_URL: "modules.mongodb.config.url",
        AUTH_JWT_SECRET: "modules.auth-jwt.config.secret",
      },
    );

    const refused = await requestPublish(PRODUCTION);

    assert.equal(refused.status, 409);
    assert.match(
      refused.refusal?.message ?? "",
      /^Production cannot start yet: it lacks its app, its MongoDB 8\.0 and 2 variables\. Nothing was pushed\./,
    );
  });

  it("names a database by the name it is sold under, not its engine's, as First-run setup does", async () => {
    await writeProjectConfig({
      redis: packageModule("@antelopejs/redis"),
      api: apiModule(5010),
    });
    cloud().setCatalog(
      DEFAULT_CATALOG.map((entry) =>
        entry.engine === "redis"
          ? { ...entry, productName: "Antelope Key-Value" }
          : entry,
      ),
    );

    const lacks = await lacksOnThePlan();
    const refused = await requestPublish(PRODUCTION);

    assert.deepEqual(
      lacks.filter(([label]) => /Key-Value|Redis/.test(label)),
      [["Production · Antelope Key-Value", "To create"]],
    );
    assert.match(
      refused.refusal?.message ?? "",
      /^Production cannot start yet: it lacks its app and its Antelope Key-Value\. /,
    );
  });

  it("publishes once First-run setup filled Production", async function () {
    this.timeout(30_000);
    await postTo("setup", "/apply");

    const started = await requestPublish(PRODUCTION);
    const job = await waitForJob();

    assert.equal(started.status, 202);
    assert.equal(job.status, "succeeded");
    assert.notEqual(
      await originBranch(repository.path, "env/production"),
      null,
    );
  });
});
