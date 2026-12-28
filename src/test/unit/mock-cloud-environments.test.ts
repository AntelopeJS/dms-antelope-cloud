import assert from "node:assert/strict";
import {
  CloudApi,
  CloudApiError,
  createDevice,
  exchangeDevice,
} from "@antelopejs/cloud-sdk";
import { type MockCloud, startMockCloud } from "../mock-cloud";

const PROJECT = "prj-acme-shop";
const COMMIT = "0123456789abcdef0123456789abcdef01234567";

async function signedInApi(mock: MockCloud): Promise<CloudApi> {
  const endpoint = { baseUrl: mock.origin };
  const device = await createDevice("mock test", endpoint);
  mock.decideDevice("approve");
  const token = await exchangeDevice(device.device_code, endpoint);
  return new CloudApi({ ...endpoint, token: token.access_token });
}

async function refusalOf(call: Promise<unknown>): Promise<[number, string]> {
  try {
    await call;
  } catch (error) {
    if (error instanceof CloudApiError) return [error.status, error.code];
    throw error;
  }
  throw new Error("The mock accepted the call");
}

async function control(
  mock: MockCloud,
  name: string,
  body: string,
): Promise<number> {
  const response = await fetch(`${mock.origin}/__mock/${name}`, {
    method: "POST",
    body,
  });
  return response.status;
}

function withSignedInMock(): () => { mock: MockCloud; api: CloudApi } {
  let running: { mock: MockCloud; api: CloudApi } | undefined;
  beforeEach(async () => {
    const mock = await startMockCloud();
    running = { mock, api: await signedInApi(mock) };
  });
  afterEach(() => running?.mock.close());
  return () => {
    if (!running) throw new Error("The mock cloud is not running");
    return running;
  };
}

describe("mock cloud environments", () => {
  const cloud = withSignedInMock();

  it("serves a promoted commit once its build succeeds", async () => {
    const { api } = cloud();
    const [, production] = await api.environments.list(PROJECT);

    const receipt = await api.environments.promote(PROJECT, production.id, {
      commit: COMMIT,
    });
    const after = await api.environments.read(PROJECT, production.id);

    assert.equal(receipt.commit, COMMIT);
    assert.deepEqual(
      [after.serving?.commit, after.target?.id],
      [COMMIT, receipt.deploymentId],
    );
  });

  it("keeps serving the previous version when the next build fails", async () => {
    const { mock, api } = cloud();
    const [preview] = await api.environments.list(PROJECT);
    mock.failNextBuild();

    await api.environments.promote(PROJECT, preview.id, { commit: COMMIT });
    const after = await api.environments.read(PROJECT, preview.id);

    assert.deepEqual(
      [after.serving?.commit, after.target?.status, after.target?.commit],
      [preview.serving?.commit, "failed", COMMIT],
    );
  });

  it("refuses an environment past the plan's allowance, and creates one within it", async () => {
    const { mock, api } = cloud();
    const created = await api.environments.create(PROJECT, {
      name: "Staging",
      branch: "env/staging",
    });
    mock.setEnvironmentAllowance(3);

    const refused = await refusalOf(
      api.environments.create(PROJECT, { name: "qa" }),
    );

    assert.equal(created.name, "staging");
    assert.deepEqual(refused, [
      409,
      "cloud.errors.limits.environments_per_project",
    ]);
    assert.deepEqual(
      (await api.readProject(PROJECT)).environments.map(({ name }) => name),
      ["preview", "production", "staging"],
    );
  });

  it("refuses as AntelopeJS Cloud does a full project, a branch git rejects and a one-letter project", async () => {
    const { mock, api } = cloud();
    mock.setEnvironmentAllowance(2);

    const refused = [
      await refusalOf(api.environments.create(PROJECT, { name: "Preview" })),
      await refusalOf(
        api.environments.create(PROJECT, { name: "qa", branch: "bad~1^" }),
      ),
      await refusalOf(api.createProject({ slug: "a" })),
    ];
    mock.setEnvironmentAllowance(null);
    const branches = [
      await refusalOf(
        api.environments.create(PROJECT, { name: "qa", branch: "env/qa/" }),
      ),
      await refusalOf(
        api.environments.create(PROJECT, { name: "qa", branch: "env qa" }),
      ),
    ];

    assert.deepEqual(refused, [
      [409, "cloud.errors.limits.environments_per_project"],
      [400, "cloud.errors.project.invalid_branch"],
      [400, "cloud.errors.projects.invalid_slug"],
    ]);
    assert.deepEqual(branches, [
      [400, "cloud.errors.project.invalid_branch"],
      [400, "cloud.errors.project.invalid_branch"],
    ]);
    assert.deepEqual(
      (await api.environments.list(PROJECT)).map(({ name }) => name),
      ["preview", "production"],
    );
  });

  it("refuses to delete a protected environment and deletes another", async () => {
    const { api } = cloud();
    const [preview, production] = await api.environments.list(PROJECT);

    const refused = await refusalOf(
      api.environments.delete(PROJECT, production.id),
    );
    await api.environments.delete(PROJECT, preview.id);

    assert.deepEqual(refused, [
      409,
      "cloud.errors.project.environment_protected",
    ]);
    assert.deepEqual(
      (await api.environments.list(PROJECT)).map(({ id }) => id),
      [production.id],
    );
  });
});

describe("mock cloud pushes", () => {
  const cloud = withSignedInMock();

  it("deploys a pushed commit on each environment that tracks the branch, as GitHub's push webhook makes it", async () => {
    const { mock, api } = cloud();
    const served = { number: 2, commit: "f".repeat(40) };
    mock.setEnvironments(PROJECT, [
      {
        id: "env-staging",
        name: "staging",
        branch: "env/staging",
        serving: served,
      },
      {
        id: "env-production",
        name: "production",
        branch: "env/production",
        serving: served,
      },
    ]);

    mock.push("env/production", COMMIT);
    const after = await api.environments.list(PROJECT);

    assert.deepEqual(
      after.map(({ name, serving, target }) => [
        name,
        serving?.commit,
        target?.commit,
      ]),
      [
        ["staging", served.commit, served.commit],
        ["production", COMMIT, COMMIT],
      ],
    );
  });

  it("takes a push over its control route, and keeps serving the previous version when its build fails", async () => {
    const { mock, api } = cloud();
    const [, before] = await api.environments.list(PROJECT);
    mock.failNextBuild();

    const status = await control(
      mock,
      "push",
      JSON.stringify({ branch: "env/production", commit: COMMIT }),
    );
    const [, after] = await api.environments.list(PROJECT);

    assert.deepEqual(
      [
        status,
        after.serving?.commit,
        after.target?.status,
        after.target?.commit,
      ],
      [204, before.serving?.commit, "failed", COMMIT],
    );
  });
});

describe("mock cloud pushed commits", () => {
  const cloud = withSignedInMock();

  it("deploys each on its environment's branch, under an id no other project's Production shares", async () => {
    const { mock, api } = cloud();
    const projects = ["prj-one", "prj-two"];
    mock.setProjects(
      projects.map((id) => ({
        id,
        slug: id,
        status: "active",
        region: "eu-central",
        environments: [],
      })),
    );

    const pushed = projects.map((id) => {
      const environmentId = `env-${id}`;
      const branch = `release/${id}`;
      mock.setEnvironments(id, [
        { id: environmentId, name: "production", branch, services: ["web"] },
      ]);
      return mock.deployments.deployCommit({ environmentId, commit: COMMIT });
    });
    const environments = await Promise.all(
      projects.map((id) => api.environments.read(id, `env-${id}`)),
    );

    assert.equal(new Set(pushed).size, 2);
    assert.deepEqual(
      environments.map(({ target }) => target?.branch),
      ["release/prj-one", "release/prj-two"],
    );
  });
});

describe("mock cloud projects and controls", () => {
  const cloud = withSignedInMock();

  it("links only a repository the GitHub installation grants", async () => {
    const { mock, api } = cloud();
    mock.grantRepositories(["acme/acme-shop"]);

    const refused = await refusalOf(
      api.projectRepository.link(PROJECT, "acme/elsewhere"),
    );
    const linked = await api.projectRepository.link(PROJECT, "Acme/Acme-Shop");

    assert.deepEqual(refused, [
      403,
      "cloud.errors.projects.repository_not_granted",
    ]);
    assert.equal(linked, "acme/acme-shop");
    assert.equal(await api.projectRepository.read(PROJECT), "acme/acme-shop");
  });

  it("creates a project with a protected Production and refuses its slug twice", async () => {
    const { api } = cloud();
    const onboarding = await api.onboardingState();

    const created = await api.createProject({
      slug: "acme-blog",
      region: onboarding.defaultRegion,
    });
    const refused = await refusalOf(api.createProject({ slug: "acme-blog" }));
    const environments = await api.environments.list(created.projectId);

    assert.deepEqual(refused, [409, "cloud.errors.projects.slug_taken"]);
    assert.deepEqual(
      environments.map(({ id, name, isProtected, serving }) => [
        id,
        name,
        isProtected,
        serving,
      ]),
      [[created.environmentId, "production", true, null]],
    );
    assert.ok(
      (await api.listProjects()).projects.some(
        ({ slug }) => slug === "acme-blog",
      ),
    );
  });

  it("creates a project whose Production builds the branch it names from a granted repository", async () => {
    const { mock, api } = cloud();
    mock.grantRepositories(["acme/acme-blog"]);
    const elsewhere = {
      slug: "acme-news",
      repository: "acme/elsewhere",
      branch: "env/production",
    };
    const blog = {
      slug: "acme-blog",
      repository: "Acme/Acme-Blog",
      branch: "env/production",
    };

    const refused = await refusalOf(api.createProject(elsewhere));
    const created = await api.createProject(blog);
    const [production] = await api.environments.list(created.projectId);

    assert.deepEqual(refused, [
      403,
      "cloud.errors.projects.repository_not_granted",
    ]);
    assert.equal(production.branch, "env/production");
    assert.deepEqual(mock.servicesOf(created.projectId), [
      {
        environment: "production",
        service: "app",
        repository: "acme/acme-blog",
        dockerfilePath: null,
      },
    ]);
  });

  it("takes the plan, GitHub and environments over its control routes, and forgets them on reset", async () => {
    const { mock, api } = cloud();
    const statuses = [
      await control(mock, "plan", '{ "environmentsPerProject": 1 }'),
      await control(mock, "github", '{ "repositories": [] }'),
      await control(
        mock,
        "environments",
        JSON.stringify({
          projectId: PROJECT,
          environments: [
            {
              id: "env-production",
              name: "production",
              serving: { number: 7, commit: COMMIT },
            },
          ],
        }),
      ),
      await control(mock, "fail-next-build", "{}"),
    ];
    const listed = await api.environments.list(PROJECT);
    const refused = await Promise.all([
      refusalOf(api.environments.create(PROJECT, { name: "qa" })),
      refusalOf(api.projectRepository.link(PROJECT, "acme/acme-shop")),
    ]);
    mock.reset();
    const restored = await signedInApi(mock);

    assert.deepEqual(statuses, [204, 204, 204, 204]);
    assert.deepEqual(
      listed.map(({ name, serving }) => [name, serving?.number]),
      [["production", 7]],
    );
    assert.deepEqual(
      refused.map(([status]) => status),
      [409, 403],
    );
    assert.deepEqual(
      (await restored.environments.list(PROJECT)).map(({ name }) => name),
      ["preview", "production"],
    );
  });
});
