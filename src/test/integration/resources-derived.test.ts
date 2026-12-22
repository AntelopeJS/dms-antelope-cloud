import assert from "node:assert/strict";
import { connectProject, withMockCloud } from "../helpers/connection";
import {
  packageModule,
  PROJECT_MODULES,
  withProjectModules,
  writeProjectConfig,
} from "../helpers/project";
import { readRows, RUNNING_MONGODB } from "../helpers/resources";

describe("Resources page derivation table", () => {
  const cloud = withMockCloud();
  withProjectModules();

  it("maps each module of the project's configuration to what it becomes on Cloud", async () => {
    await connectProject(cloud());

    const rows = await readRows("/derived", "production");

    assert.deepEqual(
      rows.map(({ label, value, tone }) => [label, value, tone]),
      [
        ["@antelopejs/api", "Runs inside the app service", "neutral"],
        ["@antelopejs/mongodb", "MongoDB to create as mongodb", "warning"],
        ["@antelopejs/postgres", "PostgreSQL: not available", "error"],
        [
          "@antelopejs/redis",
          "Antelope Key-Value Store to create as key-value",
          "warning",
        ],
        ["antelope-cloud", "Runs inside the app service", "neutral"],
      ],
    );
  });

  it("shows a module whose database already runs as running", async () => {
    await connectProject(cloud());
    cloud().setEnvironmentResources("env-production", [RUNNING_MONGODB]);

    const rows = await readRows("/derived", "production");

    assert.deepEqual(
      rows.find(({ label }) => label === "@antelopejs/mongodb"),
      {
        label: "@antelopejs/mongodb",
        value: "Running as mongodb",
        tone: "success",
      },
    );
  });

  it("lists a module of the project once, however many times its package is declared, and not when it is disabled", async () => {
    await writeProjectConfig({
      mongodb: packageModule("@antelopejs/mongodb"),
      "mongodb-replica": packageModule("@antelopejs/mongodb"),
      redis: { ...packageModule("@antelopejs/redis"), disabled: true },
    });
    await connectProject(cloud());

    const rows = await readRows("/derived", "production");

    assert.deepEqual(
      rows.map(({ label }) => label),
      ["@antelopejs/mongodb"],
    );
  });

  it("lists a local module of the project as running inside the app, with no database", async () => {
    await writeProjectConfig({
      "antelope-cloud": PROJECT_MODULES["antelope-cloud"],
    });
    await connectProject(cloud());

    const rows = await readRows("/derived", "production");

    assert.deepEqual(rows, [
      {
        label: "antelope-cloud",
        value: "Runs inside the app service",
        tone: "neutral",
        detail: "A local or git module of the project",
      },
    ]);
  });
});
