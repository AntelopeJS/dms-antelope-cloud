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

describe("mock cloud projects", () => {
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

  it("refuses a malformed volume with 400 and attaches nothing", async () => {
    const { mock, api } = cloud();

    const [status] = await refusalOf(
      api.attachServiceVolume("svc-production-web", {
        name: "files",
        mountPath: "relative/path",
        sizeGb: 0,
      }),
    );

    assert.equal(status, 400);
    assert.ok(mock.volumesOf(PROJECT).every(({ volume }) => volume === null));
  });
});
