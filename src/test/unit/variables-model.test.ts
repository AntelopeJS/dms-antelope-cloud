import assert from "node:assert/strict";
import type { EnvironmentVariable } from "@antelopejs/cloud-sdk";
import {
  type CloudEnvironment,
  deriveRows,
  parseRef,
  type VariableRow,
} from "../../variables/model";
import { feedsOf, parseProjectConfig } from "../../variables/project-config";

const PRODUCTION: CloudEnvironment = {
  id: "env-production",
  name: "production",
  services: [
    { id: "svc-web", name: "web" },
    { id: "svc-worker", name: "worker" },
  ],
};

const PREVIEW: CloudEnvironment = {
  id: "env-preview",
  name: "preview",
  services: [{ id: "svc-preview-web", name: "web" }],
};

function manual(
  serviceId: string,
  key: string,
  value: string | null,
): EnvironmentVariable {
  return {
    serviceId,
    key,
    secret: value === null,
    value,
    origin: { type: "manual" },
  };
}

const WIRED: EnvironmentVariable = {
  serviceId: "svc-web",
  key: "MONGODB_URL",
  secret: true,
  value: null,
  origin: {
    type: "resource",
    serviceId: "svc-worker",
    publishedKey: "MONGO_URL",
  },
};

function feeds(envOverrides: Record<string, string | string[]>) {
  return feedsOf(
    parseProjectConfig({ modules: {}, envOverrides }).envOverrides,
  );
}

function summary(rows: VariableRow[]): string[][] {
  return rows.map((row) => [row.environmentName, row.state, row.key, row.ref]);
}

describe("variables model", () => {
  it("orders each environment's rows wired, set by hand, then missing", () => {
    const rows = deriveRows(
      [
        {
          environment: PREVIEW,
          variables: [manual("svc-preview-web", "STRIPE_SECRET_KEY", null)],
        },
        {
          environment: PRODUCTION,
          variables: [
            manual("svc-web", "STRIPE_PUBLISHABLE_KEY", "pk_live"),
            WIRED,
            manual("svc-web", "STRIPE_SECRET_KEY", null),
          ],
        },
      ],
      feeds({
        STRIPE_WEBHOOK_SECRET: "modules.saas.config.stripe.webhookSecret",
      }),
    );

    assert.deepEqual(summary(rows), [
      [
        "preview",
        "secret",
        "STRIPE_SECRET_KEY",
        "s.svc-preview-web.STRIPE_SECRET_KEY",
      ],
      [
        "preview",
        "missing",
        "STRIPE_WEBHOOK_SECRET",
        "e.env-preview.STRIPE_WEBHOOK_SECRET",
      ],
      ["production", "wired", "MONGODB_URL", "s.svc-web.MONGODB_URL"],
      [
        "production",
        "plain",
        "STRIPE_PUBLISHABLE_KEY",
        "s.svc-web.STRIPE_PUBLISHABLE_KEY",
      ],
      [
        "production",
        "secret",
        "STRIPE_SECRET_KEY",
        "s.svc-web.STRIPE_SECRET_KEY",
      ],
      [
        "production",
        "missing",
        "STRIPE_WEBHOOK_SECRET",
        "e.env-production.STRIPE_WEBHOOK_SECRET",
      ],
    ]);
  });

  it("lists no missing row for an envOverrides name no variable can carry", () => {
    const rows = deriveRows(
      [{ environment: PREVIEW, variables: [] }],
      feeds({
        "DATABASE-URL": "modules.mongodb.config.url",
        STRIPE_WEBHOOK_SECRET: "modules.saas.config.stripe.webhookSecret",
      }),
    );

    assert.deepEqual(
      rows.map(({ ref }) => ref),
      ["e.env-preview.STRIPE_WEBHOOK_SECRET"],
    );
  });

  it("names what a wired row follows, and marks a hand-set value of the same key on another service overridden", () => {
    const rows = deriveRows(
      [
        {
          environment: PRODUCTION,
          variables: [
            WIRED,
            manual("svc-worker", "MONGODB_URL", "mongodb://db.example.test"),
          ],
        },
      ],
      feeds({}),
    );

    assert.deepEqual(rows, [
      {
        ref: "s.svc-web.MONGODB_URL",
        environmentId: "env-production",
        environmentName: "production",
        serviceId: "svc-web",
        serviceName: "web",
        key: "MONGODB_URL",
        feeds: [],
        state: "wired",
        publisherName: "worker",
        publishedKey: "MONGO_URL",
      },
      {
        ref: "s.svc-worker.MONGODB_URL",
        environmentId: "env-production",
        environmentName: "production",
        serviceId: "svc-worker",
        serviceName: "worker",
        key: "MONGODB_URL",
        feeds: [],
        state: "plain",
        value: "mongodb://db.example.test",
        overridden: true,
      },
    ]);
  });
});

describe("variables model secrets and row ids", () => {
  it("keeps no value on a secret row, even one AntelopeJS Cloud answered with a value", () => {
    const [row] = deriveRows(
      [
        {
          environment: PRODUCTION,
          variables: [
            { ...manual("svc-web", "API_TOKEN", "leaked"), secret: true },
          ],
        },
      ],
      feeds({
        API_TOKEN: ["modules.a.config.token", "modules.b.config.token"],
      }),
    );

    assert.equal(row.state, "secret");
    assert.equal(JSON.stringify(row).includes("leaked"), false);
    assert.deepEqual(row.feeds, [
      "modules.a.config.token",
      "modules.b.config.token",
    ]);
  });

  it("reads a row id, and refuses one whose key is not a variable name", () => {
    assert.deepEqual(parseRef("s.svc.web.v2.STRIPE_KEY"), {
      kind: "service",
      serviceId: "svc.web.v2",
      key: "STRIPE_KEY",
    });
    assert.deepEqual(parseRef("e.env-production.WEBHOOK_SECRET"), {
      kind: "environment",
      environmentId: "env-production",
      key: "WEBHOOK_SECRET",
    });
    assert.deepEqual(
      ["x.svc.KEY", "s.svc.1KEY", "s.svc.KEY-1", "s..KEY", "s.KEY"].map(
        parseRef,
      ),
      [undefined, undefined, undefined, undefined, undefined],
    );
  });
});

describe("variables model in an environment that runs a dashboard", () => {
  const BOTH: CloudEnvironment = {
    id: "env-production",
    name: "production",
    services: [
      { id: "svc-api", name: "api" },
      { id: "svc-dashboard", name: "dashboard" },
      { id: "svc-mongo", name: "mongodb" },
    ],
  };
  const ROLES = { apps: ["svc-api"], dashboard: "svc-dashboard" };
  const OVERRIDES = {
    JWT_SECRET: "modules.dms.config.auth.jwtSecret",
    DMS_CLIENT_BASE_URL: "modules.dms.config.clientBaseUrl",
  };

  function missing(rows: VariableRow[]): string[] {
    return rows.flatMap((row) =>
      row.state === "missing"
        ? [`${row.serviceName ?? "no service"} ${row.key} ${row.ref}`]
        : [],
    );
  }

  it("tells what is missing per service: the envOverrides keys on the app, the variables a dashboard reads on the dashboard", () => {
    const rows = deriveRows(
      [{ environment: BOTH, variables: [], roles: ROLES }],
      feeds(OVERRIDES),
    );

    assert.deepEqual(missing(rows), [
      "dashboard DMS_API_BASE_URL m.svc-dashboard.DMS_API_BASE_URL",
      "dashboard DMS_BOOTSTRAP_SECRET m.svc-dashboard.DMS_BOOTSTRAP_SECRET",
      "api DMS_CLIENT_BASE_URL m.svc-api.DMS_CLIENT_BASE_URL",
      "dashboard DMS_CLIENT_BASE_URL m.svc-dashboard.DMS_CLIENT_BASE_URL",
      "dashboard DMS_HTML_RENDER_SECRET m.svc-dashboard.DMS_HTML_RENDER_SECRET",
      "dashboard DMS_SESSION_SECRET m.svc-dashboard.DMS_SESSION_SECRET",
      "api JWT_SECRET m.svc-api.JWT_SECRET",
    ]);
  });

  it("still misses on the app a key only the dashboard holds, and on the dashboard one only the app holds", () => {
    const rows = deriveRows(
      [
        {
          environment: BOTH,
          variables: [
            manual("svc-dashboard", "DMS_CLIENT_BASE_URL", "https://d.test"),
            manual("svc-dashboard", "JWT_SECRET", null),
            manual("svc-api", "DMS_SESSION_SECRET", null),
            manual("svc-dashboard", "DMS_API_BASE_URL", "https://a.test"),
            manual("svc-dashboard", "DMS_BOOTSTRAP_SECRET", null),
          ],
          roles: ROLES,
        },
      ],
      feeds(OVERRIDES),
    );

    assert.deepEqual(missing(rows), [
      "api DMS_CLIENT_BASE_URL m.svc-api.DMS_CLIENT_BASE_URL",
      "dashboard DMS_HTML_RENDER_SECRET m.svc-dashboard.DMS_HTML_RENDER_SECRET",
      "dashboard DMS_SESSION_SECRET m.svc-dashboard.DMS_SESSION_SECRET",
      "api JWT_SECRET m.svc-api.JWT_SECRET",
    ]);
    assert.deepEqual(
      rows.flatMap((row) =>
        row.state !== "missing" && row.serviceId === "svc-dashboard"
          ? [row.feeds]
          : [],
      ),
      [[], [], [], []],
    );
  });

  it("misses a key for the environment, as without a dashboard, when several services run the app", () => {
    const rows = deriveRows(
      [
        {
          environment: BOTH,
          variables: [],
          roles: { apps: ["svc-api", "svc-mongo"], dashboard: "svc-dashboard" },
        },
        {
          environment: PREVIEW,
          variables: [],
          roles: { apps: ["svc-preview-web"], dashboard: null },
        },
      ],
      feeds({ JWT_SECRET: "modules.dms.config.auth.jwtSecret" }),
    );

    assert.deepEqual(
      missing(rows).filter((row) => row.includes("JWT_SECRET")),
      [
        "no service JWT_SECRET e.env-production.JWT_SECRET",
        "no service JWT_SECRET e.env-preview.JWT_SECRET",
      ],
    );
  });

  it("reads the id of a row one service misses", () => {
    assert.deepEqual(parseRef("m.svc-dashboard.DMS_SESSION_SECRET"), {
      kind: "missing",
      serviceId: "svc-dashboard",
      key: "DMS_SESSION_SECRET",
    });
  });
});
