import assert from "node:assert/strict";
import { z } from "zod";
import { signIn, withMockCloud } from "../helpers/connection";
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
import type { MockCloud } from "../mock-cloud";

const PROJECT = "prj-acme-blog";
const LINKED = "prj-acme-shop";
const API_PORT = 5010;
const DOCKERFILE = "frontend.Dockerfile";
const STARTER = 'FROM node:24-slim\nCMD ["ajs-dms", "start"]\n';
const CREATE_SERVICE =
  /^POST \/api\/cloud\/projects\/[^/]+\/environments\/[^/]+\/services$/;
const OPEN_APP = /^PUT \/api\/cloud\/services\/[^/]+\/network$/;
const SERVICE_LIMIT = "cloud.errors.limits.services_per_environment";
const CREATE_STAGE = `POST /api/cloud/projects/${PROJECT}/environments`;

const FROM_DASHBOARD = [
  "dashboard",
  "resources",
  "connection",
  "variables",
  "deploy",
];
const NO_MORE_SERVICES =
  /plan of the workspace includes no more services in this environment/;

const answerSchema = z.object({
  checklist: z.array(
    z.object({ step: z.string(), outcome: z.string() }).passthrough(),
  ),
  warning: z.string().optional(),
});

type Checklist = z.infer<typeof answerSchema>["checklist"];

const itemsSchema = z.object({
  items: z.array(
    z.object({
      label: z.string(),
      value: z.string(),
      tone: z.string().optional(),
    }),
  ),
});

const bannerSchema = z
  .object({ title: z.string(), description: z.string().optional() })
  .nullable();

const refusalSchema = z.object({ message: z.string() });

async function planNewProject(staging: boolean): Promise<void> {
  await postTo("setup", "/plan/new-project", {
    slug: "acme-blog",
    region: "eu-central",
  });
  await postTo("setup", "/plan/stages", { preview: false, staging });
}

async function apply(): Promise<z.infer<typeof answerSchema>> {
  const applied = await postTo("setup", "/apply");
  assert.equal(applied.status, 200, await applied.clone().text());
  return answerSchema.parse(await applied.json());
}

async function dashboardItem(): Promise<[string, string | undefined]> {
  const { items } = await readRoute("setup", "/plan", itemsSchema);
  const item = items.find(({ label }) => label === "Dashboard");
  return [item?.value ?? "no Dashboard item", item?.tone];
}

function dashboardOutcomes(checklist: Checklist): unknown[][] {
  return checklist
    .filter(({ step }) => step === "dashboard")
    .map(({ name, port, outcome }) => [name, port, outcome]);
}

/** Each service that builds from a repository: the databases the plan adds are neither the app nor the dashboard. */
function services(cloud: MockCloud, projectId = PROJECT): unknown[][] {
  const network = cloud.networkOf(projectId);
  return cloud
    .servicesOf(projectId)
    .map(({ environment, service, repository, dockerfilePath }, index) => [
      environment,
      service,
      repository,
      dockerfilePath,
      network[index].port,
      network[index].isPublic,
    ])
    .filter(([, , repository]) => repository !== null);
}

/** The requests that wrote to AntelopeJS Cloud: a resource plan is a POST that writes nothing. */
function writes(cloud: MockCloud): string[] {
  return cloud.requests.filter(
    (request) =>
      /^(PUT|POST) /.test(request) && !request.endsWith("/resource-plan"),
  );
}

function creations(cloud: MockCloud): string[] {
  return cloud.requests.filter((request) => CREATE_SERVICE.test(request));
}

describe("First-run setup gives a new project its dashboard", () => {
  const cloud = withMockCloud();
  let repository: TestRepository;

  beforeEach(async () => {
    repository = await newGitHubRepository();
    await writeProjectConfig({ ...PROJECT_MODULES, api: apiModule(API_PORT) });
  });
  afterEach(removeProjectConfig);

  it("creates the dashboard in Production once the app has its address and before the stage, then in the stage", async () => {
    await writeFiles(repository.path, { [DOCKERFILE]: STARTER });
    await signIn(cloud());
    await planNewProject(true);

    const planned = await dashboardItem();
    const { checklist, warning } = await apply();
    const requests = [...cloud().requests];
    const created = requests.findIndex((request) =>
      CREATE_SERVICE.test(request),
    );

    assert.deepEqual(planned, ["Public on port 3000", undefined]);
    assert.equal(warning, undefined);
    assert.deepEqual(dashboardOutcomes(checklist), [
      ["production", 3000, "created"],
      ["staging", 3000, "created"],
    ]);
    assert.deepEqual(
      services(cloud()).filter(([, service]) => service === "dashboard"),
      [
        ["production", "dashboard", GITHUB_REPOSITORY, DOCKERFILE, 3000, true],
        ["staging", "dashboard", GITHUB_REPOSITORY, DOCKERFILE, 3000, true],
      ],
    );
    assert.ok(
      requests.findIndex((request) => OPEN_APP.test(request)) < created,
    );
    assert.ok(created < requests.indexOf(CREATE_STAGE));
  });

  it("keeps the app the app: both services answer on their own address, and the API's port stays the app's", async () => {
    await writeFiles(repository.path, { [DOCKERFILE]: STARTER });
    await signIn(cloud());
    await planNewProject(false);

    const { checklist } = await apply();
    const done = await readRoute("setup", "/step", bannerSchema);

    assert.deepEqual(
      checklist
        .filter(({ step }) => step === "address")
        .map(({ name, port, outcome }) => [name, port, outcome]),
      [["production", API_PORT, "opened"]],
    );
    assert.deepEqual(
      services(cloud()).map(([, service, , , port, isPublic]) => [
        service,
        port,
        isPublic,
      ]),
      [
        ["app", API_PORT, true],
        ["dashboard", 3000, true],
      ],
    );
    assert.match(
      done?.description ?? "",
      /the app and the dashboard each on their own address/,
    );
  });

  it("leaves a dashboard that exists as it is on a later apply, and writes nothing", async () => {
    await writeFiles(repository.path, { [DOCKERFILE]: STARTER });
    await signIn(cloud());
    await planNewProject(false);
    await apply();
    const written = writes(cloud()).length;
    await writeFiles(repository.path, { [DOCKERFILE]: "EXPOSE 4000\n" });

    const { checklist } = await apply();

    assert.deepEqual(dashboardOutcomes(checklist), [
      ["production", 4000, "existing"],
    ]);
    assert.equal(creations(cloud()).length, 1);
    assert.equal(writes(cloud()).length, written);
  });

  it("runs the dashboard on the port its Dockerfile exposes", async () => {
    await writeFiles(repository.path, {
      [DOCKERFILE]: `${STARTER}EXPOSE 4000\n`,
    });
    await signIn(cloud());
    await planNewProject(false);

    const planned = await dashboardItem();
    const { checklist } = await apply();

    assert.deepEqual(planned, ["Public on port 4000", undefined]);
    assert.deepEqual(dashboardOutcomes(checklist), [
      ["production", 4000, "created"],
    ]);
  });
});

describe("First-run setup leaves out a dashboard it cannot or need not create", () => {
  const cloud = withMockCloud();
  let repository: TestRepository;

  beforeEach(async () => {
    repository = await newGitHubRepository();
    await writeProjectConfig({ ...PROJECT_MODULES, api: apiModule(API_PORT) });
  });
  afterEach(removeProjectConfig);

  it("creates no dashboard for a port AntelopeJS Cloud runs no service on, applies the rest, and says why", async () => {
    await writeFiles(repository.path, { [DOCKERFILE]: "EXPOSE 80\n" });
    await signIn(cloud());
    await planNewProject(false);
    const note =
      "The dashboard was not created: frontend.Dockerfile exposes port 80, and AntelopeJS Cloud runs services on ports 1024 to 65535. Change its EXPOSE and apply the plan again.";

    const planned = await dashboardItem();
    const { checklist, warning } = await apply();
    const done = await readRoute("setup", "/step", bannerSchema);

    assert.deepEqual(planned, ["Port out of range", "warning"]);
    assert.equal(warning, note);
    assert.equal(done?.description, note);
    assert.deepEqual(dashboardOutcomes(checklist), [
      [undefined, 80, "port_out_of_range"],
    ]);
    assert.deepEqual(creations(cloud()), []);
    assert.deepEqual(
      services(cloud()).map(([, service]) => service),
      ["app"],
    );
  });

  it("leaves a project the plan links as it is: no dashboard, no line about it", async () => {
    await writeFiles(repository.path, { [DOCKERFILE]: STARTER });
    await signIn(cloud());
    cloud().setEnvironments(LINKED, [
      { id: "env-closed", name: "production", services: ["app"] },
    ]);
    await postTo("setup", "/plan/existing-project", { projectId: LINKED });

    const planned = await dashboardItem();
    const { checklist } = await apply();

    assert.deepEqual(planned, ["no Dashboard item", undefined]);
    assert.deepEqual(dashboardOutcomes(checklist), []);
    assert.deepEqual(creations(cloud()), []);
  });

  it("says another service holds the dashboard's address when AntelopeJS Cloud refuses it, and creates it once it is free", async () => {
    await signIn(cloud());
    await planNewProject(false);
    await apply();
    await writeFiles(repository.path, { [DOCKERFILE]: STARTER });
    cloud().refuseExposure("cloud.errors.settings.subdomain_taken");

    const refused = await postTo("setup", "/apply");
    const { message } = refusalSchema.parse(await refused.json());
    const before = services(cloud()).map(([, service]) => service);
    cloud().refuseExposure(null);
    const { checklist } = await apply();

    assert.deepEqual(
      [refused.status, englishText(message)],
      [
        409,
        "Another service already holds the address this dashboard would get. Rename one of them in AntelopeJS Cloud, then try again.",
      ],
    );
    assert.deepEqual(before, ["app"]);
    assert.deepEqual(dashboardOutcomes(checklist), [
      ["production", 3000, "created"],
    ]);
  });

  it("applies the databases, their connection, the variables and the stage when the plan's service limit refuses the dashboard, says so, and creates it once there is room", async () => {
    await writeProjectConfig({ api: apiModule(API_PORT) }, {});
    await signIn(cloud());
    await planNewProject(false);
    await apply();
    await writeProjectConfig(
      { ...PROJECT_MODULES, api: apiModule(API_PORT) },
      {
        MONGODB_URL: "modules.mongodb.config.url",
        PUBLIC_BASE_URL: "modules.api.config.publicBaseUrl",
      },
    );
    await writeFiles(repository.path, { [DOCKERFILE]: STARTER });
    await postTo("setup", "/plan/stages", { preview: false, staging: true });
    cloud().refuseExposure(SERVICE_LIMIT);

    const limited = await apply();
    const banner = await readRoute("setup", "/step", bannerSchema);
    cloud().refuseExposure(null);
    const { checklist } = await apply();

    assert.deepEqual(
      limited.checklist
        .filter(
          ({ step, name }) =>
            name === "production" && FROM_DASHBOARD.includes(step),
        )
        .map(({ step, outcome, code, after }) => [
          step,
          outcome,
          code ?? after,
        ]),
      [
        ["dashboard", "failed", SERVICE_LIMIT],
        ["resources", "created", undefined],
        ["connection", "connected", undefined],
        ["variables", "set", undefined],
        ["deploy", "skipped", "dashboard"],
      ],
    );
    assert.deepEqual(
      limited.checklist
        .filter(({ step }) => step === "environment")
        .map(({ name, outcome }) => [name, outcome]),
      [
        ["production", "existing"],
        ["staging", "created"],
      ],
    );
    assert.match(limited.warning ?? "", NO_MORE_SERVICES);
    assert.match(banner?.description ?? "", NO_MORE_SERVICES);
    assert.deepEqual(dashboardOutcomes(checklist), [
      ["production", 3000, "created"],
      ["staging", 3000, "created"],
    ]);
  });
});
