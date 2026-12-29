import assert from "node:assert/strict";
import type { EnvironmentResource } from "@antelopejs/cloud-sdk";
import { z } from "zod";
import type { MockCloud, MockEnvironmentInput } from "../mock-cloud";
import {
  MOCK_MANAGED_PROJECT_ID as PROJECT,
  MOCK_MANAGED_TOKEN,
} from "../mock-cloud-managed";
import { DEFAULT_CATALOG } from "../mock-cloud-resources";
import { withMockCloud } from "./connection";
import { withManagedConnection } from "./managed";
import { postTo, readRoute } from "./pages";
import {
  apiModule,
  localModule,
  packageModule,
  removeProjectConfig,
  writeProjectConfig,
} from "./project";
import {
  commitAll,
  git,
  newGitHubRepository,
  tagRelease,
  type TestRepository,
  WORK_BRANCH,
  writeFiles,
} from "./repository";

export const API_PORT = 5010;
export const DASHBOARD_PORT = 3000;
export const DASHBOARD_DOCKERFILE = "frontend.Dockerfile";
/** The `frontend.Dockerfile` of the DMS starter, which builds its dashboard. */
export const STARTER_DOCKERFILE =
  'FROM node:24-slim\nCMD ["ajs-dms", "start"]\n';
export const DEVELOPMENT = "env-development";
export const PRODUCTION = "env-production";
export const APP = `svc-${PRODUCTION}-app`;
export const DASHBOARD = `svc-${PRODUCTION}-dashboard`;
export const DATABASE = `svc-${PRODUCTION}-mongodb`;
export const APP_ADDRESS = "https://acme-shop-production.example.test";
export const DASHBOARD_ADDRESS =
  "https://acme-shop-dashboard-production.example.test";

/** The modules of the DMS starter (template-dms 5fcad25), each under the key and from the package it ships with. */
export const STARTER_MODULES = {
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

/** The catalog AntelopeJS Cloud answers with: its MongoDB publishes `MONGO_URL`. */
export const STARTER_CATALOG = DEFAULT_CATALOG.map((entry) =>
  entry.module === "@antelopejs/mongodb"
    ? { ...entry, connectionVariable: "MONGO_URL" }
    : entry,
);

/** The `envOverrides` of the DMS starter's `antelope.config.ts`, as template-dms 5fcad25 ships them. */
export const OVERRIDES = {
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

export const DEVELOPMENT_ENVIRONMENT = {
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

export const EMPTY_PRODUCTION = {
  id: PRODUCTION,
  name: "production",
  branch: "env/production",
  isProtected: true,
  services: [],
};

/** A Production environment holding only the dashboard, as a partial apply leaves it. */
export function dashboardOnlyProduction(
  extra: Partial<MockEnvironmentInput> = {},
): MockEnvironmentInput {
  return {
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
    ...extra,
  };
}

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

export const bannerSchema = z
  .object({ title: z.string(), description: z.string().optional() })
  .nullable();

const stepBannerSchema = z
  .object({
    title: z.string(),
    actions: z.array(z.object({ label: z.string() })),
  })
  .nullable();

const answerSchema = z.object({
  checklist: z.array(
    z.object({ step: z.string(), outcome: z.string() }).passthrough(),
  ),
  warning: z.string().optional(),
});

/** The checklist returned by `POST /apply` on First-run setup. */
export type ApplyChecklist = z.infer<typeof answerSchema>["checklist"];

/** Plans a new `acme-blog` project in `eu-central`, with or without Staging. */
export async function planNewProject(staging = true): Promise<void> {
  await postTo("setup", "/plan/new-project", {
    slug: "acme-blog",
    region: "eu-central",
  });
  await postTo("setup", "/plan/stages", { preview: false, staging });
}

/** The title of First-run setup's banner and the labels of its actions. */
export async function stepBanner(): Promise<[string, string[]] | null> {
  const shown = await readRoute("setup", "/step", stepBannerSchema);
  return shown && [shown.title, shown.actions.map(({ label }) => label)];
}

/** What Production lacks, as the plan lists it: each row's label and value. */
export async function lacksOnThePlan(): Promise<[string, string][]> {
  const { items } = await readRoute("setup", "/plan", itemsSchema);
  return items
    .filter(({ id }) => id.startsWith("lack:"))
    .map(({ label, value }) => [label, value]);
}

/** How each of the six steps of First-run setup reads. */
export async function steps(): Promise<string[]> {
  const { items } = await readRoute("setup", "/steps", itemsSchema);
  return items.map(({ value }) => value);
}

/** Applies the plan as the owner and answers its checklist and warning. */
export async function apply(): Promise<z.infer<typeof answerSchema>> {
  const applied = await postTo("setup", "/apply");
  assert.equal(applied.status, 200, await applied.clone().text());
  return answerSchema.parse(await applied.json());
}

/** What a service of the mock holds: each variable and what its value is. */
export function held(
  cloud: MockCloud,
  serviceId: string,
): Record<string, string> {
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

/** The value of a variable a service holds by hand, `undefined` for none. */
export function secretOf(
  cloud: MockCloud,
  serviceId: string,
  key: string,
): string | undefined {
  const variable = cloud.variables.find(
    (one) => one.serviceId === serviceId && one.key === key,
  );
  return variable?.kind === "manual" ? variable.value : undefined;
}

/** Removes a variable of a service of Production as its page does: a DELETE of the Cloud API. */
export async function removeVariable(
  cloud: MockCloud,
  serviceId: string,
  key: string,
): Promise<void> {
  const removed = await fetch(
    `${cloud.origin}/api/cloud/projects/${PROJECT}/environments/${PRODUCTION}/services/${serviceId}/variables/${key}`,
    {
      method: "DELETE",
      headers: { authorization: `Bearer ${MOCK_MANAGED_TOKEN}` },
    },
  );
  assert.equal(
    removed.status,
    200,
    `Removing ${key} answered ${removed.status}`,
  );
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
  [/\/promotion$/, "promotion"],
]);

/** The writes the mock received, in order, named by what they do. */
export function writesOf(cloud: MockCloud): string[] {
  return cloud.requests.flatMap((request) => {
    const [, name] =
      [...WRITES].find(([pattern]) => pattern.test(request)) ?? [];
    return name === undefined ? [] : [name];
  });
}

/** Each service of Production, with where it builds from and how it is reached. */
export function productionServices(cloud: MockCloud): unknown[][] {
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

let repository: TestRepository | undefined;

/** The repository {@link withEmptyProduction} made for the test that runs. */
export function productionRepository(): TestRepository {
  if (!repository) throw new Error("No test runs on an empty Production");
  return repository;
}

/**
 * Commits the work tree and puts the commit on origin's `env/production`, as
 * the first publish of a project did, tagged `release/v1` or not. Answers the
 * commit.
 */
export async function publishedFirstVersion(tagged = true): Promise<string> {
  const { path } = productionRepository();
  await writeFiles(path, { "version.txt": "v1\n" });
  const commit = await commitAll(path, "Version 1");
  if (tagged) await tagRelease(path, 1);
  await git(
    path,
    "push",
    "--quiet",
    "origin",
    WORK_BRANCH,
    `${commit}:refs/heads/env/production`,
  );
  return commit;
}

/**
 * Runs the mock cloud and the module as a development environment runs it, on
 * the project Cloud makes for a DMS: Development holds its app and its
 * database, Production is protected and empty. Gives the running mock.
 */
export function withEmptyProduction(): () => MockCloud {
  const cloud = withMockCloud();
  withManagedConnection();
  beforeEach(async () => {
    repository = await newGitHubRepository();
    await writeFiles(repository.path, {
      [DASHBOARD_DOCKERFILE]: STARTER_DOCKERFILE,
    });
    await writeProjectConfig(STARTER_MODULES, OVERRIDES);
    cloud().setCatalog(STARTER_CATALOG);
    cloud().setEnvironments(PROJECT, [
      DEVELOPMENT_ENVIRONMENT,
      EMPTY_PRODUCTION,
    ]);
    cloud().setEnvironmentResources(DEVELOPMENT, [DEVELOPMENT_DATABASE]);
  });
  afterEach(removeProjectConfig);
  return cloud;
}
