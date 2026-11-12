import assert from "node:assert/strict";
import type { EnvironmentResource } from "@antelopejs/cloud-sdk";
import { plannedConnections } from "../../resources/connect";
import { parseProjectConfig } from "../../variables/project-config";

function database(
  serviceId: string,
  module: string | null,
  connectionVariable: string,
): EnvironmentResource {
  return {
    serviceId,
    name: serviceId,
    appName: serviceId,
    engine: "mongodb",
    mode: "single",
    module,
    label: "MongoDB",
    version: "8.0",
    volumeGb: 5,
    instances: 1,
    backups: true,
    connectionVariable,
    monthlyCost: null,
  };
}

const MONGODB = { source: { type: "package", package: "@antelopejs/mongodb" } };

const CONFIG = parseProjectConfig({
  modules: { store: MONGODB },
  envOverrides: { STORE_URL: "modules.store.config.url" },
});

function wanted(
  connections: ReturnType<typeof plannedConnections>,
): string[][] {
  return connections.missing.map(({ serviceId, variable, database: from }) => [
    serviceId,
    variable,
    from.serviceId,
    from.connectionVariable,
  ]);
}

describe("what connects an environment's databases to its apps", () => {
  it("gives each service that is not a database the variable that feeds the served module's url, under the module's own key", () => {
    const connections = plannedConnections(
      {
        resources: [database("db", "@antelopejs/mongodb", "MONGO_URL")],
        serviceIds: ["api", "worker", "db"],
        variables: [],
      },
      CONFIG,
    );

    assert.deepEqual(wanted(connections), [
      ["api", "STORE_URL", "db", "MONGO_URL"],
      ["worker", "STORE_URL", "db", "MONGO_URL"],
    ]);
    assert.deepEqual(connections.unfed, []);
  });

  it("follows the first of two databases that serve one module, and keeps a variable a service holds", () => {
    const connections = plannedConnections(
      {
        resources: [
          database("db-1", "@antelopejs/mongodb", "MONGO_URL"),
          database("db-2", "@antelopejs/mongodb", "MONGO_URL"),
        ],
        serviceIds: ["api", "worker"],
        variables: [{ serviceId: "worker", key: "STORE_URL" }],
      },
      CONFIG,
    );

    assert.deepEqual(wanted(connections), [
      ["api", "STORE_URL", "db-1", "MONGO_URL"],
    ]);
  });

  it("takes nothing for a database that serves no module, or one the project does not load", () => {
    const connections = plannedConnections(
      {
        resources: [
          database("cache", "@antelopejs/redis", "REDIS_URL"),
          database("spare", null, "MONGO_URL"),
        ],
        serviceIds: ["api"],
        variables: [],
      },
      CONFIG,
    );

    assert.deepEqual(connections, { missing: [], unfed: [] });
  });

  it("reports the path to feed, with a name to suggest, when no entry a variable can be named after feeds it", () => {
    const connections = plannedConnections(
      {
        resources: [database("db", "@antelopejs/mongodb", "MONGO_URL")],
        serviceIds: ["api"],
        variables: [],
      },
      parseProjectConfig({
        modules: { "main-store": MONGODB },
        envOverrides: {
          "not a name": "modules.main-store.config.url",
          STORE_NAME: "modules.main-store.config.database",
        },
      }),
    );

    assert.deepEqual(connections.missing, []);
    assert.deepEqual(
      connections.unfed.map(({ path, suggestion }) => [path, suggestion]),
      [["modules.main-store.config.url", "MAIN_STORE_URL"]],
    );
  });
});
