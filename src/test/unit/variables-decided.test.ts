import assert from "node:assert/strict";
import {
  type DecidedFacts,
  type DecidedPlan,
  type DecidedService,
  planDecided,
} from "../../variables/decided";
import { parseProjectConfig } from "../../variables/project-config";

const API: DecidedService = {
  id: "svc-api",
  name: "api",
  address: "https://acme.example.test",
};

const DASHBOARD: DecidedService = {
  id: "svc-dashboard",
  name: "dashboard",
  address: "https://acme-dashboard.example.test",
};

function npm(name: string) {
  return { source: { type: "package", package: name }, config: {} };
}

const MODULES = {
  api: npm("@antelopejs/api"),
  dms: npm("@antelopejs/dms"),
  auth: npm("@antelopejs/auth-jwt"),
  mail: npm("@antelopejs/smtp"),
  saas: npm("@acme/saas"),
};

function configOf(envOverrides: Record<string, string | string[]>) {
  return parseProjectConfig({ modules: MODULES, envOverrides });
}

const DMS = configOf({
  PUBLIC_BASE_URL: "modules.api.config.publicBaseUrl",
  DMS_CLIENT_BASE_URL: "modules.dms.config.clientBaseUrl",
  DMS_CLIENT_IP_HEADER: "modules.dms.config.auth.clientIpHeader",
  JWT_SECRET: "modules.dms.config.auth.jwtSecret",
  DMS_HTML_RENDER_SECRET: "modules.dms.config.htmlRender.serviceSecret",
  DMS_BOOTSTRAP_SECRET: "modules.dms.config.frontend.bootstrapSecret",
  AUTH_JWT_SECRET: "modules.auth.config.secret",
  SMTP_PASSWORD: "modules.mail.config.password",
  STORAGE_PATH: "modules.dms.config.storage.path",
  DATABASE_NAME: "modules.dms.config.database.name",
});

function facts(over: Partial<DecidedFacts> = {}): DecidedFacts {
  return {
    app: API,
    dashboard: DASHBOARD,
    expectsDashboard: true,
    appVolume: null,
    unneeded: new Set(),
    held: new Set(),
    followable: new Set(),
    ...over,
  };
}

function sets({ sets: planned }: DecidedPlan): string[] {
  return planned.map(({ serviceName, key, content }) => {
    if (content.kind === "plain") {
      return `${serviceName} ${key} = ${content.value}`;
    }
    return content.kind === "secret"
      ? `${serviceName} ${key} secret of ${content.group}`
      : `${serviceName} ${key} setup token`;
  });
}

function left({ left: values }: DecidedPlan): string[] {
  return values.map(
    ({ serviceName, key, reason }) => `${serviceName} ${key} ${reason}`,
  );
}

function reasonOf(plan: DecidedPlan, service: string, key: string) {
  return (
    plan.left.find(
      (value) => value.serviceName === service && value.key === key,
    )?.reason ?? null
  );
}

describe("the values AntelopeJS Cloud can decide", () => {
  it("sets the addresses, the gateway's header and the secrets the project owns on the app and the dashboard, the setup token last", () => {
    const plan = planDecided(facts(), DMS);

    assert.deepEqual(sets(plan), [
      "api PUBLIC_BASE_URL = https://acme.example.test",
      "api DMS_CLIENT_BASE_URL = https://acme-dashboard.example.test",
      "api DMS_CLIENT_IP_HEADER = X-Client-IP",
      "api JWT_SECRET secret of svc-api JWT_SECRET",
      "api DMS_HTML_RENDER_SECRET secret of html_render",
      "api DMS_BOOTSTRAP_SECRET secret of bootstrap",
      "api AUTH_JWT_SECRET secret of svc-api AUTH_JWT_SECRET",
      "dashboard DMS_API_BASE_URL = https://acme.example.test",
      "dashboard DMS_CLIENT_BASE_URL = https://acme-dashboard.example.test",
      "dashboard DMS_SESSION_SECRET secret of svc-dashboard DMS_SESSION_SECRET",
      "dashboard DMS_BOOTSTRAP_SECRET secret of bootstrap",
      "dashboard DMS_HTML_RENDER_SECRET secret of html_render",
      "dashboard DMS_CLIENT_IP_HEADER = X-Client-IP",
      "api DMS_SETUP_TOKEN setup token",
    ]);
    assert.deepEqual(left(plan), [
      "api SMTP_PASSWORD yours",
      "api STORAGE_PATH yours",
      "api DATABASE_NAME yours",
    ]);
  });

  it("plans no variable a service holds, neither to set nor as left", () => {
    const held = [
      "svc-api PUBLIC_BASE_URL",
      "svc-api JWT_SECRET",
      "svc-api SMTP_PASSWORD",
      "svc-api DMS_SETUP_TOKEN",
      "svc-dashboard DMS_SESSION_SECRET",
      "svc-dashboard DMS_CLIENT_IP_HEADER",
    ];

    const plan = planDecided(facts({ held: new Set(held) }), DMS);

    const planned = [...plan.sets, ...plan.left].map(
      ({ serviceName, key }) =>
        `svc-${serviceName === "api" ? "api" : "dashboard"} ${key}`,
    );
    assert.deepEqual(
      planned.filter((one) => held.includes(one)),
      [],
    );
    assert.ok(planned.includes("svc-dashboard DMS_API_BASE_URL"));
  });

  it("generates no credential of another service, whatever its name", () => {
    const plan = planDecided(
      facts(),
      configOf({
        STRIPE_SECRET_KEY: "modules.saas.config.stripe.secretKey",
        SAAS_JWT_SECRET: "modules.saas.config.auth.jwtSecret",
        SMTP_PASSWORD: "modules.mail.config.password",
        DMS_API_TOKEN: "modules.dms.config.integrations.token",
        NOT_A_MODULE: "logging.secret",
      }),
    );

    assert.deepEqual(left(plan).slice(0, 5), [
      "api STRIPE_SECRET_KEY yours",
      "api SAAS_JWT_SECRET yours",
      "api SMTP_PASSWORD yours",
      "api DMS_API_TOKEN yours",
      "api NOT_A_MODULE yours",
    ]);
    assert.deepEqual(
      plan.sets
        .filter(({ serviceName }) => serviceName === "api")
        .map(({ key }) => key),
      ["DMS_SETUP_TOKEN"],
    );
  });
});

describe("the values AntelopeJS Cloud leaves to the person", () => {
  it("decides a variable only when every path it feeds takes the same value", () => {
    const plan = planDecided(
      facts({ dashboard: null, expectsDashboard: false }),
      configOf({
        SIGNING_SECRET: [
          "modules.dms.config.auth.jwtSecret",
          "modules.auth.config.secret",
        ],
        MIXED: [
          "modules.dms.config.auth.jwtSecret",
          "modules.dms.config.clientBaseUrl",
        ],
        HALF_KNOWN: [
          "modules.dms.config.auth.jwtSecret",
          "modules.saas.config.secret",
        ],
      }),
    );

    assert.deepEqual(sets(plan).slice(0, 1), [
      "api SIGNING_SECRET secret of svc-api SIGNING_SECRET",
    ]);
    assert.deepEqual(left(plan), ["api MIXED yours", "api HALF_KNOWN yours"]);
  });

  it("leaves an address to the person while the service it names has none", () => {
    const closedApp = planDecided(
      facts({ app: { ...API, address: null } }),
      DMS,
    );
    const closedDashboard = planDecided(
      facts({ dashboard: { ...DASHBOARD, address: null } }),
      DMS,
    );
    const noDashboardYet = planDecided(facts({ dashboard: null }), DMS);
    const dashboardElsewhere = planDecided(
      facts({ dashboard: null, expectsDashboard: false }),
      DMS,
    );

    assert.deepEqual(
      [
        reasonOf(closedApp, "api", "PUBLIC_BASE_URL"),
        reasonOf(closedApp, "dashboard", "DMS_API_BASE_URL"),
        reasonOf(closedDashboard, "api", "DMS_CLIENT_BASE_URL"),
        reasonOf(closedDashboard, "dashboard", "DMS_CLIENT_BASE_URL"),
        reasonOf(noDashboardYet, "api", "DMS_CLIENT_BASE_URL"),
        reasonOf(dashboardElsewhere, "api", "DMS_CLIENT_BASE_URL"),
      ],
      [
        "app_has_no_address",
        "app_has_no_address",
        "dashboard_has_no_address",
        "dashboard_has_no_address",
        "dashboard_has_no_address",
        "yours",
      ],
    );
  });

  it("points the folder of file-storage-local at the app's volume, and leaves it as one the app needs a volume for while it has none", () => {
    const files = parseProjectConfig({
      modules: { files: npm("@antelopejs/file-storage-local") },
      envOverrides: {
        FILE_STORAGE_PATH: "modules.files.config.storagePath",
        FILE_STORAGE_URL: "modules.files.config.baseUrl",
      },
    });
    const withVolume = planDecided(facts({ appVolume: "/data/files" }), files);
    const without = planDecided(facts(), files);

    assert.deepEqual(sets(withVolume).slice(0, 1), [
      "api FILE_STORAGE_PATH = /data/files",
    ]);
    assert.deepEqual(left(without).slice(0, 2), [
      "api FILE_STORAGE_PATH app_needs_volume",
      "api FILE_STORAGE_URL yours",
    ]);
  });

  it("leaves a variable a database of the environment publishes to the Resources page", () => {
    const plan = planDecided(
      facts({
        dashboard: null,
        expectsDashboard: false,
        followable: new Set(["svc-api MONGODB_URL"]),
      }),
      configOf({
        MONGODB_URL: "modules.mongodb.config.url",
        REDIS_URL: "modules.redis.config.url",
      }),
    );

    assert.deepEqual(left(plan), [
      "api MONGODB_URL resources",
      "api REDIS_URL yours",
    ]);
  });
});

describe("the secrets AntelopeJS Cloud generates once", () => {
  it("generates the secret the app and the dashboard share for both together, or for neither", () => {
    const shared = (plan: DecidedPlan) => [
      sets(plan).filter((one) => one.endsWith("secret of bootstrap")),
      left(plan).filter((one) => one.includes("DMS_BOOTSTRAP_SECRET")),
    ];

    assert.deepEqual(shared(planDecided(facts(), DMS)), [
      [
        "api DMS_BOOTSTRAP_SECRET secret of bootstrap",
        "dashboard DMS_BOOTSTRAP_SECRET secret of bootstrap",
      ],
      [],
    ]);
    assert.deepEqual(
      shared(
        planDecided(
          facts({ held: new Set(["svc-dashboard DMS_BOOTSTRAP_SECRET"]) }),
          DMS,
        ),
      ),
      [[], ["api DMS_BOOTSTRAP_SECRET shared_held"]],
    );
    assert.deepEqual(
      shared(
        planDecided(
          facts({ held: new Set(["svc-api DMS_BOOTSTRAP_SECRET"]) }),
          DMS,
        ),
      ),
      [[], ["dashboard DMS_BOOTSTRAP_SECRET shared_held"]],
    );
    assert.deepEqual(shared(planDecided(facts({ dashboard: null }), DMS)), [
      [],
      ["api DMS_BOOTSTRAP_SECRET dashboard_first"],
    ]);
    assert.deepEqual(
      shared(
        planDecided(facts({ dashboard: null, expectsDashboard: false }), DMS),
      ),
      [[], ["api DMS_BOOTSTRAP_SECRET yours"]],
    );
    assert.deepEqual(
      shared(
        planDecided(
          facts(),
          configOf({ JWT_SECRET: "modules.dms.config.auth.jwtSecret" }),
        ),
      ),
      [[], ["dashboard DMS_BOOTSTRAP_SECRET yours"]],
    );
    assert.deepEqual(shared(planDecided(facts({ app: null }), DMS)), [
      [],
      ["dashboard DMS_BOOTSTRAP_SECRET yours"],
    ]);
  });

  it("generates each shared secret apart: one a service holds leaves the other generated for both", () => {
    const plan = planDecided(
      facts({ held: new Set(["svc-dashboard DMS_BOOTSTRAP_SECRET"]) }),
      DMS,
    );

    assert.deepEqual(
      [
        sets(plan).filter((one) => one.includes("DMS_HTML_RENDER_SECRET")),
        left(plan).filter((one) => one.includes("_SECRET")),
      ],
      [
        [
          "api DMS_HTML_RENDER_SECRET secret of html_render",
          "dashboard DMS_HTML_RENDER_SECRET secret of html_render",
        ],
        ["api DMS_BOOTSTRAP_SECRET shared_held"],
      ],
    );
  });

  it("generates the setup token for the app of a DMS that holds none, and for no other project", () => {
    const token = (plan: DecidedPlan) =>
      sets(plan).filter((one) => one.endsWith("setup token"));
    const withoutDms = parseProjectConfig({
      modules: { api: npm("@antelopejs/api") },
      envOverrides: { PUBLIC_BASE_URL: "modules.api.config.publicBaseUrl" },
    });

    assert.deepEqual(
      [
        token(planDecided(facts(), DMS)),
        token(
          planDecided(
            facts({ held: new Set(["svc-api DMS_SETUP_TOKEN"]) }),
            DMS,
          ),
        ),
        token(planDecided(facts({ app: null }), DMS)),
        token(planDecided(facts(), withoutDms)),
      ],
      [["api DMS_SETUP_TOKEN setup token"], [], [], []],
    );
  });
});
