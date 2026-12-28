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
  PUBLISH_REQUEST,
  requestPublish,
  waitForJob,
} from "../helpers/publishing";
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

const PRODUCTION = { ...PUBLISH_REQUEST, environment: "production" };
const PRODUCTION_ID = "env-production";
const MODULES = {
  mongodb: packageModule("@antelopejs/mongodb"),
  api: apiModule(5010),
};

const READ_OF_VARIABLES = new RegExp(
  String.raw`^GET .*\/environments\/${PRODUCTION_ID}\/variables$`,
);
const READ_OF_ENVIRONMENTS =
  /^GET \/api\/cloud\/projects\/[^/]+\/environments$/;

const FAILURES = [
  { name: "is down", status: 503, code: null, said: /answered 503\b/ },
  {
    name: "answers a server error with its code",
    status: 500,
    code: "cloud.errors.internal",
    said: /answered 500 cloud\.errors\.internal/,
  },
  {
    name: "refuses the read",
    status: 403,
    code: "cloud.errors.access.forbidden",
    said: /answered 403 cloud\.errors\.access\.forbidden/,
  },
  {
    name: "refuses the read with another client error",
    status: 409,
    code: "cloud.errors.project.busy",
    said: /answered 409 cloud\.errors\.project\.busy/,
  },
];

const refusalBodySchema = z.object({
  error: z.string(),
  message: z.string(),
  refusal: z.object({
    code: z.string(),
    environment: z.string(),
    status: z.number().nullable(),
    cloudCode: z.string().nullable(),
  }),
});

/** Every ref origin holds and every ref the work tree holds: what a git write would change. */
async function gitState(repository: TestRepository): Promise<string[]> {
  return [
    await git(repository.path, "ls-remote", "origin"),
    await git(repository.path, "for-each-ref"),
    await git(repository.path, "status", "--porcelain"),
  ];
}

/** Makes AntelopeJS Cloud answer `status` and `code` to the read of Production's variables. */
function failVariables(
  cloud: ReturnType<typeof withMockCloud>,
  status: number,
  code: string | null,
): void {
  cloud().failRequests({
    when: (request) => READ_OF_VARIABLES.test(request),
    status,
    code,
  });
}

describe("Publish to a Production of a managed project that AntelopeJS Cloud cannot confirm can start", () => {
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
        id: PRODUCTION_ID,
        name: "production",
        branch: "env/production",
        isProtected: true,
      },
    ]);
    const applied = await postTo("setup", "/apply");
    assert.equal(applied.status, 200, await applied.clone().text());
  });
  afterEach(removeProjectConfig);

  it("refuses before any git write whatever AntelopeJS Cloud answers mid-check, and says it could not confirm", async () => {
    const before = await gitState(repository);

    for (const { name, status, code, said } of FAILURES) {
      failVariables(cloud, status, code);

      const refused = await requestPublish(PRODUCTION);

      assert.equal(refused.status, 409, name);
      assert.equal(refused.refusal?.code, "environment_unconfirmed", name);
      assert.match(
        refused.refusal?.message ?? "",
        /could not confirm that Production can start.*Nothing was pushed\. Try again/s,
      );
      assert.match(refused.refusal?.message ?? "", said);
      assert.deepEqual(await gitState(repository), before, name);
    }
    assert.equal(await originBranch(repository.path, "env/production"), null);
  });

  it("publishes again once AntelopeJS Cloud answers", async () => {
    failVariables(cloud, 503, null);
    const refused = await requestPublish(PRODUCTION);
    cloud().failRequests(null);

    const started = await requestPublish(PRODUCTION);
    await waitForJob();

    assert.equal(refused.status, 409);
    assert.equal(started.status, 202);
  });

  it("refuses an environment that AntelopeJS Cloud stopped listing between the two reads of the publish", async () => {
    let reads = 0;
    cloud().failRequests({
      when: (request) => {
        if (!READ_OF_ENVIRONMENTS.test(request)) return false;
        reads += 1;
        if (reads === 2) {
          cloud().setEnvironments(PROJECT, [
            { id: "env-development", name: "development", services: ["app"] },
          ]);
        }
        return false;
      },
      status: 500,
      code: null,
    });
    const before = await gitState(repository);

    const refused = await requestPublish(PRODUCTION);

    assert.equal(refused.status, 409);
    assert.equal(refused.refusal?.code, "unknown_environment");
    assert.match(
      refused.refusal?.message ?? "",
      /AntelopeJS Cloud does not list Production.*Nothing was pushed/s,
    );
    assert.deepEqual(await gitState(repository), before);
  });
});

describe("Promotion of Staging's version to a Production that AntelopeJS Cloud cannot confirm can start", () => {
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
        id: PRODUCTION_ID,
        name: "production",
        branch: "env/production",
        isProtected: true,
      },
    ]);
    const applied = await postTo("setup", "/apply");
    assert.equal(applied.status, 200, await applied.clone().text());
  });
  afterEach(removeProjectConfig);

  it("refuses before any write and says AntelopeJS Cloud could not confirm, with its status and error code", async () => {
    failVariables(cloud, 503, "cloud.errors.unavailable");
    const before = await gitState(repository);
    const requests = cloud().requests.length;

    const refused = await postTo(
      "environments",
      "/promote?environment=env-staging",
    );

    assert.equal(refused.status, 409);
    const { error, message, refusal } = refusalBodySchema.parse(
      await refused.json(),
    );
    assert.equal(error, "environment_unconfirmed");
    assert.match(
      message,
      /could not confirm that Production can start.*answered 503 cloud\.errors\.unavailable.*Try again/s,
    );
    assert.equal(refusal.environment, "production");
    assert.equal(refusal.status, 503);
    assert.equal(refusal.cloudCode, "cloud.errors.unavailable");
    assert.deepEqual(await gitState(repository), before);
    assert.deepEqual(
      cloud()
        .requests.slice(requests)
        .filter(
          (request) =>
            !request.startsWith("GET ") && !request.endsWith("/resource-plan"),
        ),
      [],
    );
  });
});
