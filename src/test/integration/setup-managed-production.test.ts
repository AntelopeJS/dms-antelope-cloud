import assert from "node:assert/strict";
import logEvents, {
  type Log,
} from "@antelopejs/interface-core/logging/listener";
import {
  APP,
  APP_ADDRESS,
  apply,
  API_PORT,
  bannerSchema,
  DASHBOARD,
  DASHBOARD_ADDRESS,
  DASHBOARD_DOCKERFILE,
  DASHBOARD_PORT,
  DATABASE,
  DEVELOPMENT,
  DEVELOPMENT_ENVIRONMENT,
  EMPTY_PRODUCTION,
  held,
  lacksOnThePlan,
  productionServices,
  removeVariable,
  secretOf,
  steps,
  withEmptyProduction,
  writesOf,
} from "../helpers/managed-production";
import { postTo, readRoute } from "../helpers/pages";
import { PUBLISH_REQUEST, requestPublish } from "../helpers/publishing";
import { GITHUB_REPOSITORY } from "../helpers/repository";
import { listRows } from "../helpers/variables";
import type { MockCloud } from "../mock-cloud";
import { MOCK_MANAGED_PROJECT_ID as PROJECT } from "../mock-cloud-managed";
import { z } from "zod";

const SECRET = /^[0-9a-f]{64}$/;
const SERVICE_LIMIT = "cloud.errors.resources.over_service_limit";

/** Every request that wrote to the development environment or its services. */
function developmentWrites(cloud: MockCloud): string[] {
  return cloud.requests.filter(
    (request) =>
      !request.startsWith("GET ") &&
      (request.includes(DEVELOPMENT) || request.includes(`-${DEVELOPMENT}-`)),
  );
}

const rowsSchema = z.object({
  items: z.array(z.object({ id: z.string(), value: z.string() })),
});

/** What the plan says it does with Production. */
async function productionRow(): Promise<string | undefined> {
  const { items } = await readRoute("setup", "/plan", rowsSchema);
  return items.find(({ id }) => id === "production")?.value;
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
  ["Production · app · DMS_SETUP_TOKEN", "Generated secret"],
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
  DMS_SETUP_TOKEN: "secret",
};

const FILLED_DASHBOARD = {
  DMS_API_BASE_URL: APP_ADDRESS,
  DMS_CLIENT_BASE_URL: DASHBOARD_ADDRESS,
  DMS_CLIENT_IP_HEADER: "X-Client-IP",
  DMS_SESSION_SECRET: "secret",
  DMS_BOOTSTRAP_SECRET: "secret",
  DMS_HTML_RENDER_SECRET: "secret",
};

describe("First-run setup of a managed project whose Production is empty", () => {
  const cloud = withEmptyProduction();

  it("plans the app with its volume, the dashboard, the database and every variable Production lacks, and nothing of Development", async () => {
    assert.deepEqual(await lacksOnThePlan(), EXPECTED_LACKS);
    assert.equal(await productionRow(), "Gets what it lacks");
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
    assert.equal(await productionRow(), "Kept as it is");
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

/** What the module answered and logged while `run` ran. */
async function answeredAndLogged(
  run: () => Promise<string[]>,
): Promise<string[]> {
  const logs: Log[] = [];
  const keep = (log: Log): void => {
    logs.push(log);
  };
  logEvents.register(keep);
  try {
    return [
      ...(await run()),
      ...logs.map(({ args }) => args.map(String).join(" ")),
    ];
  } finally {
    logEvents.unregister(keep);
  }
}

describe("First-run setup of a managed project gives Production's app its setup token", () => {
  const cloud = withEmptyProduction();
  const TOKEN = "DMS_SETUP_TOKEN";

  it("sets it as a secret, and never answers nor logs its value", async () => {
    const texts = await answeredAndLogged(async () => {
      const applied = await (await postTo("setup", "/apply")).text();
      const pages = await Promise.all(
        ["/plan", "/steps", "/step"].map(async (path) =>
          JSON.stringify(await readRoute("setup", path, z.unknown())),
        ),
      );
      return [applied, ...pages];
    });
    const token = secretOf(cloud(), APP, TOKEN) ?? "";

    assert.equal(held(cloud(), APP)[TOKEN], "secret");
    assert.match(token, SECRET);
    assert.equal(held(cloud(), DASHBOARD)[TOKEN], undefined);
    assert.ok(texts.length > 4, "the module logged");
    assert.deepEqual(
      texts.filter((text) => text.includes(token)),
      [],
    );
  });

  it("adds a token the app lost on the next apply and leaves every other secret as it was", async () => {
    await apply();
    const before = cloud().variables.filter((one) => one.key !== TOKEN);
    await removeVariable(cloud(), APP, TOKEN);

    assert.deepEqual(await lacksOnThePlan(), [
      ["Production · app · DMS_SETUP_TOKEN", "Generated secret"],
    ]);
    await apply();

    assert.match(secretOf(cloud(), APP, TOKEN) ?? "", SECRET);
    assert.deepEqual(
      cloud().variables.filter((one) => one.key !== TOKEN),
      before,
    );
  });

  it("never replaces a token the app holds, which an admin may have used", async () => {
    await apply();
    const token = secretOf(cloud(), APP, TOKEN);
    await apply();

    assert.match(token ?? "", SECRET);
    assert.equal(secretOf(cloud(), APP, TOKEN), token);
  });
});

describe("First-run setup of a managed project whose app and dashboard hold a secret apart", () => {
  const cloud = withEmptyProduction();

  it("is not ready while the app holds the secret they share and the dashboard lacks it, refuses a publish, and generates both once the held one is removed", async () => {
    await apply();
    await removeVariable(cloud(), DASHBOARD, "DMS_BOOTSTRAP_SECRET");

    const lacks = await lacksOnThePlan();
    const second = await apply();
    const refused = await requestPublish({
      ...PUBLISH_REQUEST,
      environment: "production",
    });

    assert.deepEqual(
      lacks.map(([label]) => label),
      ["Production · dashboard · DMS_BOOTSTRAP_SECRET"],
    );
    assert.match(lacks[0][1], /remove .* on Variables/i);
    assert.match(second.warning ?? "", /Production lacks 1 variable/);
    assert.equal(refused.status, 409);
    assert.equal(refused.refusal?.code, "environment_incomplete");
    assert.match(refused.refusal?.message ?? "", /lacks 1 variable/);
    assert.equal(
      secretOf(cloud(), DASHBOARD, "DMS_BOOTSTRAP_SECRET"),
      undefined,
    );
    assert.deepEqual(await steps(), [
      "Done",
      "Done",
      "Done",
      "Now",
      "Waiting",
      "Waiting",
    ]);

    await removeVariable(cloud(), APP, "DMS_BOOTSTRAP_SECRET");
    const repaired = await apply();

    assert.equal(repaired.warning, undefined);
    assert.match(secretOf(cloud(), APP, "DMS_BOOTSTRAP_SECRET") ?? "", SECRET);
    assert.equal(
      secretOf(cloud(), APP, "DMS_BOOTSTRAP_SECRET"),
      secretOf(cloud(), DASHBOARD, "DMS_BOOTSTRAP_SECRET"),
    );
    assert.deepEqual(await lacksOnThePlan(), []);
  });
});

describe("First-run setup of a managed project that has no Production", () => {
  const cloud = withEmptyProduction();

  it("is not ready after an apply, which never creates Production, and says where to create it", async () => {
    cloud().setEnvironments(PROJECT, [DEVELOPMENT_ENVIRONMENT]);

    const { warning } = await apply();

    assert.equal(
      warning,
      "Production does not exist in this project: create it on the Environments page.",
    );
    assert.deepEqual(await steps(), [
      "Done",
      "Done",
      "Done",
      "Now",
      "Waiting",
      "Waiting",
    ]);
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
