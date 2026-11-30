import assert from "node:assert/strict";
import type { EnvironmentResource } from "@antelopejs/cloud-sdk";
import { z } from "zod";
import { withMockCloud } from "../helpers/connection";
import { withManagedConnection } from "../helpers/managed";
import { postTo, readRoute } from "../helpers/pages";
import {
  apiModule,
  localModule,
  packageModule,
  removeProjectConfig,
  writeProjectConfig,
} from "../helpers/project";
import {
  GITHUB_REPOSITORY,
  newGitHubRepository,
  writeFiles,
} from "../helpers/repository";
import { listRows } from "../helpers/variables";
import type { MockCloud } from "../mock-cloud";
import { MOCK_MANAGED_PROJECT_ID as PROJECT } from "../mock-cloud-managed";
import { DEFAULT_CATALOG } from "../mock-cloud-resources";

const API_PORT = 5010;
const DASHBOARD_PORT = 3000;
const DASHBOARD_DOCKERFILE = "frontend.Dockerfile";
const STARTER = 'FROM node:24-slim\nCMD ["ajs-dms", "start"]\n';
const DEVELOPMENT = "env-development";
const PRODUCTION = "env-production";
const APP = `svc-${PRODUCTION}-app`;
const DASHBOARD = `svc-${PRODUCTION}-dashboard`;
const DATABASE = `svc-${PRODUCTION}-mongodb`;
const APP_ADDRESS = "https://acme-shop-production.example.test";
const DASHBOARD_ADDRESS = "https://acme-shop-dashboard-production.example.test";
const SECRET = /^[0-9a-f]{64}$/;
const SERVICE_LIMIT = "cloud.errors.resources.over_service_limit";

/** The modules of the DMS starter (template-dms 5fcad25), each under the key and from the package it ships with. */
const MODULES = {
  "template-dms": localModule("."),
  dms: packageModule("@antelopejs/dms"),
  "dms-assistant": packageModule("@antelopejs/dms-assistant"),
  "dms-antelope-cloud": packageModule("@antelopejs/dms-antelope-cloud"),
  mongodb: packageModule("@antelopejs/mongodb"),
  "auth-jwt": packageModule("@antelopejs/auth-jwt"),
  api: apiModule(API_PORT),
  "file-storage-local": packageModule("@antelopejs/file-storage-local"),
  nodemailer: packageModule("@antelopejs/nodemailer"),
};

/** The `envOverrides` of the DMS starter's `antelope.config.ts`, as template-dms 5fcad25 ships them. */
const OVERRIDES = {
  MONGODB_URL: "modules.mongodb.config.url",
  JWT_SECRET: "modules.dms.config.auth.jwtSecret",
  AUTH_JWT_SECRET: "modules.auth-jwt.config.secret",
  DMS_BOOTSTRAP_SECRET: "modules.dms.config.frontend.bootstrapSecret",
  DMS_CLIENT_BASE_URL: "modules.dms.config.clientBaseUrl",
  API_PUBLIC_BASE_URL: "modules.api.config.publicBaseUrl",
  DMS_HTML_RENDER_SECRET: "modules.dms.config.htmlRender.serviceSecret",
  FILE_STORAGE_PATH: "modules.file-storage-local.config.storagePath",
  ANTELOPE_CLOUD_SECRET_KEY: "modules.dms-antelope-cloud.config.secretKey",
  ANTELOPE_CLOUD_API_URL: "modules.dms-antelope-cloud.config.apiUrl",
  ANTELOPE_CLOUD_TOKEN: "modules.dms-antelope-cloud.config.managed.token",
  ANTELOPE_CLOUD_PROJECT_ID:
    "modules.dms-antelope-cloud.config.managed.projectId",
};

/** The MongoDB Cloud gave the development environment, which publishes `MONGO_URL`. */
const DEVELOPMENT_DATABASE: EnvironmentResource = {
  serviceId: `svc-${DEVELOPMENT}-mongodb`,
  name: "mongodb",
  appName: "mongodb-development",
  engine: "mongodb",
  mode: "single",
  label: "MongoDB",
  version: "8.0",
  volumeGb: 5,
  instances: 1,
  backups: true,
  connectionVariable: "MONGO_URL",
  monthlyCost: null,
  module: "@antelopejs/mongodb",
};

const DEVELOPMENT_ENVIRONMENT = {
  id: DEVELOPMENT,
  name: "development",
  branch: null,
  services: [
    {
      name: "app",
      dockerfilePath: "dev.Dockerfile",
      volume: { name: "workspace", mountPath: "/workspace", sizeGb: 1 },
    },
    { name: "mongodb", managed: true },
  ],
};

const EMPTY_PRODUCTION = {
  id: PRODUCTION,
  name: "production",
  branch: "env/production",
  isProtected: true,
  services: [],
};

const itemsSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      value: z.string(),
      detail: z.string().optional(),
    }),
  ),
});

const bannerSchema = z
  .object({ title: z.string(), description: z.string().optional() })
  .nullable();

const answerSchema = z.object({
  checklist: z.array(
    z.object({ step: z.string(), outcome: z.string() }).passthrough(),
  ),
  warning: z.string().optional(),
});

/** What Production lacks, as the plan lists it: each row's label and value. */
async function lacksOnThePlan(): Promise<[string, string][]> {
  const { items } = await readRoute("setup", "/plan", itemsSchema);
  return items
    .filter(({ id }) => id.startsWith("lack:"))
    .map(({ label, value }) => [label, value]);
}

async function steps(): Promise<string[]> {
  const { items } = await readRoute("setup", "/steps", itemsSchema);
  return items.map(({ value }) => value);
}

async function apply(): Promise<z.infer<typeof answerSchema>> {
  const applied = await postTo("setup", "/apply");
  assert.equal(applied.status, 200, await applied.clone().text());
  return answerSchema.parse(await applied.json());
}

/** What a service of the mock holds: each variable and what its value is. */
function held(cloud: MockCloud, serviceId: string): Record<string, string> {
  return Object.fromEntries(
    cloud.variables
      .filter((variable) => variable.serviceId === serviceId)
      .map((variable): [string, string] => [
        variable.key,
        variable.kind === "wired"
          ? `follows ${variable.publisher} ${variable.publishedKey}`
          : variable.secret
            ? "secret"
            : variable.value,
      ]),
  );
}

function secretOf(
  cloud: MockCloud,
  serviceId: string,
  key: string,
): string | undefined {
  const variable = cloud.variables.find(
    (one) => one.serviceId === serviceId && one.key === key,
  );
  return variable?.kind === "manual" ? variable.value : undefined;
}

const WRITES = new Map<RegExp, string>([
  [
    /^POST \/api\/cloud\/projects\/[^/]+\/environments\/[^/]+\/services$/,
    "service",
  ],
  [/^POST \/api\/cloud\/services\/[^/]+\/volumes$/, "volume"],
  [/\/resource-plan\/apply$/, "resources"],
  [/\/variables\/references$/, "reference"],
  [/^PUT .*\/variables\//, "variable"],
  [/^PUT \/api\/cloud\/services\/[^/]+\/(port|network)$/, "address"],
]);

/** The writes the mock received, in order, named by what they do. */
function writesOf(cloud: MockCloud): string[] {
  return cloud.requests.flatMap((request) => {
    const [, name] =
      [...WRITES].find(([pattern]) => pattern.test(request)) ?? [];
    return name === undefined ? [] : [name];
  });
}

function productionServices(cloud: MockCloud): unknown[][] {
  const network = cloud.networkOf(PROJECT);
  return cloud
    .servicesOf(PROJECT)
    .map(({ environment, service, repository, dockerfilePath }, index) => [
      environment,
      service,
      repository,
      dockerfilePath,
      network[index].port,
      network[index].isPublic,
    ])
    .filter(([environment]) => environment === "production");
}

/** Every request that wrote to the development environment or its services. */
function developmentWrites(cloud: MockCloud): string[] {
  return cloud.requests.filter(
    (request) =>
      !request.startsWith("GET ") &&
      (request.includes(DEVELOPMENT) || request.includes(`-${DEVELOPMENT}-`)),
  );
}

const EXPECTED_LACKS: [string, string][] = [
  ["Production · App", "To create"],
  ["Production · Dashboard", "To create"],
  ["Production · MongoDB 8.0", "To create"],
  ["Production · app · MONGODB_URL", "Follows its database"],
  ["Production · app · JWT_SECRET", "Generated secret"],
  ["Production · app · AUTH_JWT_SECRET", "Generated secret"],
  ["Production · app · DMS_BOOTSTRAP_SECRET", "Generated secret"],
  ["Production · app · DMS_CLIENT_BASE_URL", "Public address"],
  ["Production · app · API_PUBLIC_BASE_URL", "Public address"],
  ["Production · app · DMS_HTML_RENDER_SECRET", "Generated secret"],
  ["Production · app · FILE_STORAGE_PATH", "Folder on the volume"],
  ["Production · dashboard · DMS_API_BASE_URL", "Public address"],
  ["Production · dashboard · DMS_CLIENT_BASE_URL", "Public address"],
  ["Production · dashboard · DMS_SESSION_SECRET", "Generated secret"],
  ["Production · dashboard · DMS_BOOTSTRAP_SECRET", "Generated secret"],
  ["Production · dashboard · DMS_HTML_RENDER_SECRET", "Generated secret"],
  ["Production · dashboard · DMS_CLIENT_IP_HEADER", "Fixed value"],
];

const FILLED_APP = {
  MONGODB_URL: `follows ${DATABASE} MONGO_URL`,
  JWT_SECRET: "secret",
  AUTH_JWT_SECRET: "secret",
  DMS_BOOTSTRAP_SECRET: "secret",
  DMS_CLIENT_BASE_URL: DASHBOARD_ADDRESS,
  API_PUBLIC_BASE_URL: APP_ADDRESS,
  DMS_HTML_RENDER_SECRET: "secret",
  FILE_STORAGE_PATH: "/data/files",
};

const FILLED_DASHBOARD = {
  DMS_API_BASE_URL: APP_ADDRESS,
  DMS_CLIENT_BASE_URL: DASHBOARD_ADDRESS,
  DMS_CLIENT_IP_HEADER: "X-Client-IP",
  DMS_SESSION_SECRET: "secret",
  DMS_BOOTSTRAP_SECRET: "secret",
  DMS_HTML_RENDER_SECRET: "secret",
};

/**
 * Runs the mock cloud and the module as a development environment runs it, on
 * the project Cloud makes for a DMS: Development holds its app and its
 * database, Production is protected and empty. Gives the running mock.
 */
function withEmptyProduction(): () => MockCloud {
  const cloud = withMockCloud();
  withManagedConnection();
  beforeEach(async () => {
    const repository = await newGitHubRepository();
    await writeFiles(repository.path, { [DASHBOARD_DOCKERFILE]: STARTER });
    await writeProjectConfig(MODULES, OVERRIDES);
    cloud().setCatalog(
      DEFAULT_CATALOG.map((entry) =>
        entry.module === "@antelopejs/mongodb"
          ? { ...entry, connectionVariable: "MONGO_URL" }
          : entry,
      ),
    );
    cloud().setEnvironments(PROJECT, [
      DEVELOPMENT_ENVIRONMENT,
      EMPTY_PRODUCTION,
    ]);
    cloud().setEnvironmentResources(DEVELOPMENT, [DEVELOPMENT_DATABASE]);
  });
  afterEach(removeProjectConfig);
  return cloud;
}

describe("First-run setup of a managed project whose Production is empty", () => {
  const cloud = withEmptyProduction();

  it("plans the app with its volume, the dashboard, the database and every variable Production lacks, and nothing of Development", async () => {
    assert.deepEqual(await lacksOnThePlan(), EXPECTED_LACKS);
  });

  it("applies all of it to Production in an order that lets each part start, wires it, and leaves Development alone", async () => {
    const { warning } = await apply();

    assert.equal(warning, undefined);
    assert.deepEqual(productionServices(cloud()), [
      ["production", "app", GITHUB_REPOSITORY, null, API_PORT, true],
      [
        "production",
        "dashboard",
        GITHUB_REPOSITORY,
        DASHBOARD_DOCKERFILE,
        DASHBOARD_PORT,
        true,
      ],
      ["production", "mongodb", null, null, null, false],
    ]);
    assert.deepEqual(
      cloud()
        .volumesOf(PROJECT)
        .filter(({ environment }) => environment === "production")
        .map(({ service, volume }) => [service, volume]),
      [
        ["app", { name: "files", mountPath: "/data/files", sizeGb: 1 }],
        ["dashboard", null],
        ["mongodb", null],
      ],
    );
    assert.deepEqual(held(cloud(), APP), FILLED_APP);
    assert.deepEqual(held(cloud(), DASHBOARD), FILLED_DASHBOARD);
    assert.deepEqual(
      [...new Set(writesOf(cloud()))],
      ["service", "volume", "resources", "reference", "variable"],
    );
    assert.deepEqual(developmentWrites(cloud()), []);
    assert.deepEqual(await lacksOnThePlan(), []);
  });

  it("gives the app and the dashboard the same generated secrets where they must share one", async () => {
    await apply();

    for (const key of ["DMS_BOOTSTRAP_SECRET", "DMS_HTML_RENDER_SECRET"]) {
      assert.equal(
        secretOf(cloud(), APP, key),
        secretOf(cloud(), DASHBOARD, key),
        key,
      );
    }
    const own = ["JWT_SECRET", "AUTH_JWT_SECRET"].map((key) =>
      secretOf(cloud(), APP, key),
    );
    assert.match(own[0] ?? "", SECRET);
    assert.match(own[1] ?? "", SECRET);
    assert.notEqual(own[0], own[1]);
  });

  it("lists on the Variables page what Production lacks of the starter's overrides, never this module's own, and nothing once applied", async () => {
    const lacking = async (): Promise<string[]> =>
      (await listRows())
        .filter(
          ({ state, environmentName }) =>
            state === "missing" && environmentName === "production",
        )
        .map(({ key }) => key);

    assert.deepEqual(await lacking(), [
      "API_PUBLIC_BASE_URL",
      "AUTH_JWT_SECRET",
      "DMS_BOOTSTRAP_SECRET",
      "DMS_CLIENT_BASE_URL",
      "DMS_HTML_RENDER_SECRET",
      "FILE_STORAGE_PATH",
      "JWT_SECRET",
      "MONGODB_URL",
    ]);
    await apply();
    assert.deepEqual(await lacking(), []);
  });

  it("reads Done on every step only once Cloud holds the app, the dashboard and the database", async () => {
    const before = await steps();
    await apply();
    const after = await steps();

    assert.deepEqual(before, [
      "Done",
      "Done",
      "Done",
      "Now",
      "Waiting",
      "Waiting",
    ]);
    assert.deepEqual(after, ["Done", "Done", "Done", "Done", "Done", "Done"]);
    assert.deepEqual(
      productionServices(cloud()).map(([, service]) => service),
      ["app", "dashboard", "mongodb"],
    );
    assert.equal(
      (await readRoute("setup", "/step", bannerSchema))?.title,
      "acme-shop is ready on AntelopeJS Cloud",
    );
  });
});

describe("First-run setup of a managed project whose Production is half applied or refused", () => {
  const cloud = withEmptyProduction();

  it("completes a Production that holds a dashboard alone, without a second dashboard, and creates nothing when run again", async () => {
    cloud().setEnvironments(PROJECT, [
      DEVELOPMENT_ENVIRONMENT,
      {
        ...EMPTY_PRODUCTION,
        url: APP_ADDRESS,
        services: [
          {
            name: "dashboard",
            dockerfilePath: DASHBOARD_DOCKERFILE,
            port: DASHBOARD_PORT,
            isPublic: true,
          },
        ],
      },
    ]);

    await apply();
    const created = productionServices(cloud()).map(([, service]) => service);
    const writes = writesOf(cloud()).length;
    await apply();

    assert.deepEqual(created, ["dashboard", "app", "mongodb"]);
    assert.equal(writesOf(cloud()).length, writes);
    assert.deepEqual(await steps(), [
      "Done",
      "Done",
      "Done",
      "Done",
      "Done",
      "Done",
    ]);
  });

  it("shows a refused call with its status and error code, goes on with what does not depend on it, and never says ready", async () => {
    cloud().setTier("free");

    const { checklist, warning } = await apply();
    const refused = checklist.filter(({ outcome }) => outcome === "failed");
    const banner = await readRoute("setup", "/step", bannerSchema);

    assert.deepEqual(refused, [
      {
        step: "resources",
        name: "production",
        outcome: "failed",
        status: 409,
        code: SERVICE_LIMIT,
      },
    ]);
    assert.match(warning ?? "", new RegExp(`409.*${SERVICE_LIMIT}`));
    assert.deepEqual(
      productionServices(cloud()).map(([, service]) => service),
      ["app", "dashboard"],
    );
    assert.equal(held(cloud(), APP).FILE_STORAGE_PATH, "/data/files");
    assert.deepEqual(await steps(), [
      "Done",
      "Done",
      "Done",
      "Now",
      "Waiting",
      "Waiting",
    ]);
    assert.doesNotMatch(banner?.title ?? "", /ready/);
    assert.match(
      banner?.description ?? "",
      new RegExp(`409.*${SERVICE_LIMIT}`),
    );
  });
});
