import assert from "node:assert/strict";
import { z } from "zod";
import { postRoute, signIn, withMockCloud } from "../helpers/connection";
import { englishText } from "../helpers/locale";
import { postTo, readRoute } from "../helpers/pages";
import {
  apiModule,
  PROJECT_MODULES,
  removeProjectConfig,
  writeProjectConfig,
} from "../helpers/project";
import {
  GITHUB_REPOSITORY,
  newGitHubRepository,
  type TestRepository,
  writeFiles,
} from "../helpers/repository";
import { postResourcesRoute, RUNNING_MONGODB } from "../helpers/resources";
import type { MockCloud } from "../mock-cloud";

const PROJECT = "prj-acme-shop";
const ENVIRONMENT = "env-closed";
const API_PORT = 5010;
const DOCKERFILE = "frontend.Dockerfile";
const STARTER = 'FROM node:24-slim\nCMD ["ajs-dms", "start"]\n';
const SERVICE_WRITE =
  /^(PUT|POST) \/api\/cloud\/(services|projects\/[^/]+\/environments\/[^/]+\/services)/;

const dialogSchema = z.object({
  title: z.string(),
  description: z.string().optional(),
  blocked: z.boolean().optional(),
});

const rowsSchema = z.object({
  results: z.array(
    z.object({
      _id: z.string(),
      address: z.string().nullable(),
      dashboard: z.string().nullable(),
      canAddDashboard: z.boolean(),
    }),
  ),
});

const refusalSchema = z.object({ message: z.string() });

async function linked(cloud: MockCloud, services: string[]): Promise<void> {
  await signIn(cloud);
  cloud.setEnvironments(PROJECT, [
    { id: ENVIRONMENT, name: "preview", services },
  ]);
  await postRoute("/project", { projectId: PROJECT });
}

function readDialog(): Promise<z.infer<typeof dialogSchema>> {
  return readRoute(
    "environments",
    `/dashboard-dialog?environment=${ENVIRONMENT}`,
    dialogSchema,
  );
}

function addDashboard(environment = ENVIRONMENT): Promise<Response> {
  return postTo("environments", `/dashboard?environment=${environment}`);
}

async function row(): Promise<(string | boolean | null)[]> {
  const { results } = await readRoute("environments", "/rows", rowsSchema);
  const [{ address, dashboard, canAddDashboard }] = results;
  return [address, dashboard, canAddDashboard];
}

async function refusalOf(response: Response): Promise<[number, string]> {
  const { message } = refusalSchema.parse(await response.json());
  return [response.status, englishText(message) ?? message];
}

function services(cloud: MockCloud): unknown[][] {
  const network = cloud.networkOf(PROJECT);
  return cloud
    .servicesOf(PROJECT)
    .map(({ service, repository, dockerfilePath }, index) => [
      service,
      repository,
      dockerfilePath,
      network[index].port,
      network[index].isPublic,
    ]);
}

function serviceWrites(cloud: MockCloud): string[] {
  return cloud.requests.filter((request) => SERVICE_WRITE.test(request));
}

describe("Environments page gives an environment its dashboard", () => {
  const cloud = withMockCloud();
  let repository: TestRepository;

  beforeEach(async () => {
    repository = await newGitHubRepository();
    await writeProjectConfig({ ...PROJECT_MODULES, api: apiModule(API_PORT) });
  });
  afterEach(removeProjectConfig);

  it("offers the dashboard where the repository builds one, says what it creates, then creates it open on its own address", async () => {
    await writeFiles(repository.path, { [DOCKERFILE]: STARTER });
    await linked(cloud(), ["app"]);

    const before = await row();
    const dialog = await readDialog();
    const added = await addDashboard();
    const after = await row();

    assert.deepEqual(before, [null, null, true]);
    assert.equal(dialog.title, "Add the dashboard to Preview?");
    assert.match(
      dialog.description ?? "",
      /built from the repository by frontend\.Dockerfile.*port 3000.*open to the internet/,
    );
    assert.notEqual(dialog.blocked, true);
    assert.equal(added.status, 200, await added.clone().text());
    assert.deepEqual(services(cloud()), [
      ["app", "acme/acme-shop", null, null, false],
      ["dashboard", GITHUB_REPOSITORY, DOCKERFILE, 3000, true],
    ]);
    assert.deepEqual(after, [
      null,
      "https://acme-shop-preview.example.test",
      false,
    ]);
  });

  it("still gives the app its address beside the dashboard, on the API's port, and shows both", async () => {
    await writeFiles(repository.path, { [DOCKERFILE]: STARTER });
    await linked(cloud(), ["app"]);
    await addDashboard();

    const given = await postTo(
      "environments",
      `/address?environment=${ENVIRONMENT}`,
    );
    const [address, dashboard] = await row();

    assert.equal(given.status, 200, await given.clone().text());
    assert.deepEqual(
      services(cloud()).map(([service, , , port, isPublic]) => [
        service,
        port,
        isPublic,
      ]),
      [
        ["app", API_PORT, true],
        ["dashboard", 3000, true],
      ],
    );
    assert.notEqual(address, null);
    assert.notEqual(dashboard, null);
    assert.notEqual(address, dashboard);
  });

  it("refuses to open an environment that runs the dashboard alone, instead of taking the dashboard's address for the app's", async () => {
    await writeFiles(repository.path, { [DOCKERFILE]: STARTER });
    await linked(cloud(), []);
    await addDashboard();

    const [address, dashboard] = await row();
    const refused = await refusalOf(
      await postTo("environments", `/address?environment=${ENVIRONMENT}`),
    );

    assert.deepEqual(
      [address, dashboard],
      [null, "https://acme-shop-preview.example.test"],
    );
    assert.deepEqual(refused, [
      409,
      "This environment runs no app service, or several, so this DMS cannot tell which one the internet should reach. Open the right one in AntelopeJS Cloud.",
    ]);
  });

  it("creates no second dashboard when asked again, and leaves the one that answers as it is", async () => {
    await writeFiles(repository.path, { [DOCKERFILE]: STARTER });
    await linked(cloud(), ["app"]);
    await addDashboard();
    const written = serviceWrites(cloud()).length;

    const again = await addDashboard();

    assert.equal(again.status, 200, await again.clone().text());
    assert.equal(serviceWrites(cloud()).length, written);
    assert.equal(
      services(cloud()).filter(([service]) => service === "dashboard").length,
      1,
    );
  });

  for (const answers of ["omitted", "refused"] as const) {
    it(`knows the dashboard by its name when AntelopeJS Cloud's settings leave its Dockerfile ${answers}`, async () => {
      await writeFiles(repository.path, { [DOCKERFILE]: STARTER });
      await linked(cloud(), ["app"]);
      await addDashboard();
      cloud().answerDockerfiles(answers);
      const written = serviceWrites(cloud()).length;

      const [, dashboard, canAdd] = await row();
      const again = await addDashboard();

      assert.notEqual(dashboard, null);
      assert.equal(canAdd, false);
      assert.equal(again.status, 200, await again.clone().text());
      assert.equal(serviceWrites(cloud()).length, written);
    });
  }
});

describe("Environments page while AntelopeJS Cloud does not say what builds a service", () => {
  const cloud = withMockCloud();

  beforeEach(async () => {
    const repository = await newGitHubRepository();
    await writeFiles(repository.path, { [DOCKERFILE]: STARTER });
    await writeProjectConfig({ ...PROJECT_MODULES, api: apiModule(API_PORT) });
  });
  afterEach(removeProjectConfig);

  it("creates no second dashboard beside one of another name", async () => {
    await signIn(cloud());
    cloud().setEnvironments(PROJECT, [
      {
        id: ENVIRONMENT,
        name: "preview",
        services: ["app", { name: "ui", dockerfilePath: DOCKERFILE }],
      },
    ]);
    await postRoute("/project", { projectId: PROJECT });
    cloud().failRequests({
      when: (request) => request.endsWith("/settings"),
      status: 503,
      code: null,
    });

    const refused = await addDashboard();

    assert.deepEqual(
      [refused.status, services(cloud()).map(([service]) => service)],
      [502, ["app", "ui"]],
    );
  });
});

describe("Environments page refuses a dashboard it cannot create", () => {
  const cloud = withMockCloud();
  let repository: TestRepository;

  beforeEach(async () => {
    repository = await newGitHubRepository();
    await writeProjectConfig({ ...PROJECT_MODULES, api: apiModule(API_PORT) });
  });
  afterEach(removeProjectConfig);

  it("blocks the dialog and refuses without frontend.Dockerfile, and offers nothing on the row", async () => {
    await linked(cloud(), ["app"]);

    const dialog = await readDialog();
    const refused = await refusalOf(await addDashboard());
    const [, , canAdd] = await row();

    assert.deepEqual(
      [dialog.title, dialog.blocked],
      ["Preview can't get a dashboard yet", true],
    );
    assert.deepEqual(refused, [
      409,
      "The repository has no frontend.Dockerfile at its root, so there is no dashboard to build. Add the one of the DMS starter, then try again.",
    ]);
    assert.equal(canAdd, false);
    assert.deepEqual(serviceWrites(cloud()), []);
  });

  it("blocks the dialog and refuses a Dockerfile that exposes a port AntelopeJS Cloud runs no service on", async () => {
    await writeFiles(repository.path, { [DOCKERFILE]: "EXPOSE 80\n" });
    await linked(cloud(), ["app"]);

    const dialog = await readDialog();
    const refused = await refusalOf(await addDashboard());

    assert.deepEqual(
      [dialog.title, dialog.blocked],
      ["Preview can't get a dashboard yet", true],
    );
    assert.match(dialog.description ?? "", /exposes port 80/);
    assert.deepEqual(refused, [
      409,
      "frontend.Dockerfile exposes a port AntelopeJS Cloud runs no service on: it runs services on ports 1024 to 65535. Change its EXPOSE, then try again.",
    ]);
    assert.deepEqual(serviceWrites(cloud()), []);
  });

  it("refuses an environment the project does not have, and a repository AntelopeJS Cloud cannot see", async () => {
    await writeFiles(repository.path, { [DOCKERFILE]: STARTER });
    await linked(cloud(), ["app"]);

    const gone = await refusalOf(await addDashboard("env-gone"));
    cloud().grantRepositories([]);
    const unseen = await refusalOf(await addDashboard());

    assert.deepEqual(gone, [
      422,
      "AntelopeJS Cloud has no such environment in this project.",
    ]);
    assert.deepEqual(unseen, [
      422,
      "AntelopeJS Cloud can't see this repository yet, so it cannot build the dashboard from it: install the AntelopeJS Cloud GitHub App on it, then try again.",
    ]);
    assert.deepEqual(
      services(cloud()).map(([service]) => service),
      ["app"],
    );
  });

  it("connects the app to its database and leaves the dashboard without the connection string", async () => {
    await writeProjectConfig(
      { ...PROJECT_MODULES, api: apiModule(API_PORT) },
      { MONGODB_URL: "modules.mongodb.config.url" },
    );
    await writeFiles(repository.path, { [DOCKERFILE]: STARTER });
    await linked(cloud(), ["app", "mongodb"]);
    cloud().setEnvironmentResources(ENVIRONMENT, [
      { ...RUNNING_MONGODB, serviceId: `svc-${ENVIRONMENT}-mongodb` },
    ]);
    await addDashboard();

    const connected = await postResourcesRoute("/apply", "preview");

    assert.equal(connected.status, 200, await connected.clone().text());
    assert.deepEqual(
      cloud()
        .variables.filter(
          ({ key, serviceId }) =>
            key === "MONGODB_URL" &&
            serviceId.startsWith(`svc-${ENVIRONMENT}-`),
        )
        .map(({ serviceId }) => serviceId),
      [`svc-${ENVIRONMENT}-app`],
    );
  });
});
