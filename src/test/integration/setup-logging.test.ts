import assert from "node:assert/strict";
import type { EnvironmentResource } from "@antelopejs/cloud-sdk";
import logEvents, {
  type Log,
} from "@antelopejs/interface-core/logging/listener";
import { withMockCloud } from "../helpers/connection";
import { withManagedConnection } from "../helpers/managed";
import { postTo } from "../helpers/pages";
import {
  apiModule,
  packageModule,
  removeProjectConfig,
  writeProjectConfig,
} from "../helpers/project";
import { newGitHubRepository } from "../helpers/repository";
import {
  MOCK_MANAGED_PROJECT_ID as PROJECT,
  MOCK_MANAGED_TOKEN,
} from "../mock-cloud-managed";

const CHANNEL = "antelope-cloud";
const SERVICES = `/api/cloud/projects/${PROJECT}/environments/env-production/services`;
const RESOURCES = `/api/cloud/projects/${PROJECT}/environments/env-production/resource-plan/apply`;

const FREE_TEXT =
  "The value sk_live_mock_echoed is refused\n[WARN] POST /api/cloud/forged 200";

const DEVELOPMENT_DATABASE: EnvironmentResource = {
  serviceId: "svc-env-development-mongodb",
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

/** What the module logged while `run` ran, one line each. */
async function logged(run: () => Promise<void>): Promise<string[]> {
  const logs: Log[] = [];
  const keep = (log: Log): void => {
    if (log.channel === CHANNEL) logs.push(log);
  };
  logEvents.register(keep);
  try {
    await run();
  } finally {
    logEvents.unregister(keep);
  }
  return logs.map(({ args }) => args.map(String).join(" "));
}

describe("Logging of the plan and the apply of a managed project", () => {
  const cloud = withMockCloud();
  withManagedConnection();

  beforeEach(async () => {
    await newGitHubRepository();
    await writeProjectConfig(
      {
        mongodb: packageModule("@antelopejs/mongodb"),
        api: apiModule(5010),
        dms: packageModule("@antelopejs/dms"),
      },
      {
        MONGODB_URL: "modules.mongodb.config.url",
        AUTH_JWT_SECRET: "modules.dms.config.auth.jwtSecret",
      },
    );
    cloud().setEnvironments(PROJECT, [
      { id: "env-development", name: "development", services: ["app"] },
      { id: "env-production", name: "production", branch: "env/production" },
    ]);
    cloud().setEnvironmentResources("env-development", [DEVELOPMENT_DATABASE]);
  });
  afterEach(removeProjectConfig);

  it("logs each Cloud call with its method, path, status and error code, and each decision of the apply", async () => {
    cloud().setApplyBusy(true);

    const lines = await logged(async () => {
      await postTo("setup", "/apply");
    });

    assert.ok(lines.includes(`POST ${SERVICES} 200`), "the app's creation");
    assert.ok(
      lines.includes(
        `POST ${RESOURCES} 503 cloud.errors.resources.apply_in_progress`,
      ),
      "the refused databases",
    );
    assert.ok(
      lines.includes("apply production: app created"),
      "the decision about the app",
    );
    assert.ok(
      lines.includes(
        "apply production: resources failed, AntelopeJS Cloud answered 503 cloud.errors.resources.apply_in_progress",
      ),
      "the failed step",
    );
  });

  it("logs a refusal in free text as its status alone, on one line", async () => {
    cloud().failRequests({
      when: (request) => request === `POST ${RESOURCES}`,
      status: 422,
      code: FREE_TEXT,
    });

    const lines = await logged(async () => {
      await postTo("setup", "/apply");
    });

    assert.ok(lines.includes(`POST ${RESOURCES} 422`), "the refused call");
    assert.ok(
      lines.includes(
        "apply production: resources failed, AntelopeJS Cloud answered 422 api_error",
      ),
      "the failed step",
    );
    assert.deepEqual(
      lines.filter((line) => /sk_live|forged|\n/.test(line)),
      [],
    );
  });

  it("never logs the token, a secret nor the value of a variable", async () => {
    const lines = await logged(async () => {
      await postTo("setup", "/apply");
    });
    const values = cloud().variables.flatMap((variable) =>
      variable.kind === "manual" ? [variable.value] : [],
    );

    assert.ok(values.length > 0, "the apply set variables");
    assert.ok(lines.length > 0, "the module logged");
    assert.deepEqual(
      lines.filter((line) =>
        [MOCK_MANAGED_TOKEN, ...values].some((secret) => line.includes(secret)),
      ),
      [],
    );
  });
});
