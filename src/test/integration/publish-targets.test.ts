import assert from "node:assert/strict";
import { connectProject, withMockCloud } from "../helpers/connection";
import {
  PUBLISH_REQUEST,
  publishAndWait,
  readSummary,
  requestPublish,
  waitForJob,
} from "../helpers/publishing";
import {
  git,
  newRepository,
  originBranch,
  pushPipeline,
  type TestRepository,
  writeFiles,
} from "../helpers/repository";
import type { MockEnvironmentInput } from "../mock-cloud";

const PROJECT = "prj-acme-shop";
const TIMEOUT_MS = 30_000;
const NOT_CREATED = { commit: null, version: null };

function stage(
  name: string,
  overrides: Partial<MockEnvironmentInput> = {},
): MockEnvironmentInput {
  return { id: `env-${name}`, name, branch: `env/${name}`, ...overrides };
}

/** What a refused publish must leave as it was: every ref and the working copy. */
function repositoryState(path: string): Promise<string[]> {
  return Promise.all([
    git(path, "for-each-ref"),
    git(path, "ls-files", "--stage"),
    git(path, "status", "--porcelain"),
  ]);
}

async function offered(): Promise<string[]> {
  return (await readSummary()).environments.map(({ name }) => name);
}

describe("Publish targets of the project a DMS publishes", function () {
  this.timeout(TIMEOUT_MS);

  const cloud = withMockCloud();
  let repository: TestRepository;

  beforeEach(async () => {
    repository = await newRepository();
    await writeFiles(repository.path, { "pages/orders.ts": "orders\n" });
    await connectProject(cloud());
  });

  it("offers Staging, not created yet, to a Staging and Production project whose repository has no environment branch", async () => {
    cloud().setEnvironments(PROJECT, [stage("staging"), stage("production")]);

    const summary = await readSummary();

    assert.deepEqual(summary.environments, [
      { name: "staging", branch: "env/staging", ...NOT_CREATED },
    ]);
    assert.equal(summary.ready, true);
  });

  it("offers the project's environments in pipeline order with the commit each branch holds, and none for a branch no environment builds", async () => {
    const commits = await pushPipeline(repository.path);
    cloud().setEnvironments(PROJECT, [
      stage("production"),
      stage("qa"),
      stage("staging"),
    ]);

    const summary = await readSummary();

    assert.deepEqual(
      summary.environments.map(({ name, commit }) => [name, commit]),
      [
        ["staging", commits.staging],
        ["qa", null],
      ],
    );
  });

  it("offers Production to a project with no stage before it, and a publish to it moves env/production", async () => {
    cloud().setEnvironments(PROJECT, [
      stage("production", { isProtected: true }),
    ]);

    const names = await offered();
    const job = await publishAndWait({
      ...PUBLISH_REQUEST,
      environment: "production",
    });

    assert.deepEqual(names, ["production"]);
    assert.deepEqual(
      [job.status, await originBranch(repository.path, "env/production")],
      ["succeeded", await git(repository.path, "rev-parse", "HEAD")],
    );
  });

  for (const [request, environments, environment, text] of [
    [
      "a publish to Production while Staging comes before it",
      [stage("staging"), stage("production")],
      "production",
      "Production only receives promoted versions.",
    ],
    [
      "a publish to an environment the project does not have",
      [stage("staging"), stage("production")],
      "preview",
      "This project has no Preview environment on AntelopeJS Cloud. Create it on the Environments page, or choose another environment.",
    ],
    [
      "a publish to an environment that builds another branch",
      [stage("qa", { branch: "main" }), stage("production")],
      "qa",
      "AntelopeJS Cloud does not deploy Qa from a branch of its own named env/qa, so a publish does not reach it. Choose another environment.",
    ],
  ] as const) {
    it(`refuses ${request}, in words, and leaves the repository as it was`, async () => {
      cloud().setEnvironments(PROJECT, [...environments]);
      const before = await repositoryState(repository.path);

      const answer = await requestPublish({ ...PUBLISH_REQUEST, environment });

      assert.deepEqual(
        [
          answer.status,
          answer.refusal?.code,
          answer.refusal?.field,
          answer.refusal?.message,
        ],
        [400, "invalid_input", "environment", text],
      );
      assert.deepEqual(await repositoryState(repository.path), before);
    });
  }

  it("says a publish would deploy nothing when no environment of the project builds an env/ branch", async () => {
    cloud().setEnvironments(PROJECT, [stage("production", { branch: null })]);

    const summary = await readSummary();

    assert.deepEqual(
      [summary.ready, summary.refusal?.code, summary.environments],
      [false, "no_publish_target", []],
    );
  });

  it("offers what the repository holds when AntelopeJS Cloud does not answer for the project", async () => {
    cloud().setEnvironments(PROJECT, [stage("staging"), stage("production")]);
    cloud().loseAnswers(1);

    assert.deepEqual(await offered(), ["preview"]);
  });
});

describe("Publish to an environment whose name is as long as AntelopeJS Cloud allows", function () {
  this.timeout(TIMEOUT_MS);

  const cloud = withMockCloud();

  it("offers it and moves its branch", async () => {
    const name = "customer-acceptance-".padEnd(63, "x");
    const { path } = await newRepository();
    await writeFiles(path, { "pages/orders.ts": "orders\n" });
    await connectProject(cloud());
    cloud().setEnvironments(PROJECT, [stage(name), stage("production")]);

    const names = await offered();
    const answer = await requestPublish({
      ...PUBLISH_REQUEST,
      environment: name,
    });

    assert.deepEqual(names, ["production", name]);
    assert.equal(answer.status, 202, answer.refusal?.message);
    assert.equal((await waitForJob()).status, "succeeded");
    assert.equal(
      await originBranch(path, `env/${name}`),
      await git(path, "rev-parse", "HEAD"),
    );
  });
});

describe("Publish targets of a DMS that publishes no project", function () {
  this.timeout(TIMEOUT_MS);

  it("offers the repository's environment branches but production, in stage order", async () => {
    const repository = await newRepository();
    await pushPipeline(repository.path);

    assert.deepEqual(await offered(), ["preview", "staging"]);
  });
});
