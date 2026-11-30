import assert from "node:assert/strict";
import { connectProject, withMockCloud } from "../helpers/connection";
import {
  packageModule,
  removeProjectConfig,
  writeProjectConfig,
} from "../helpers/project";
import { listRows } from "../helpers/variables";

const PROJECT = "prj-acme-shop";

const MODULES = {
  "antelope-cloud": packageModule("@antelopejs/dms-antelope-cloud"),
  dms: packageModule("@antelopejs/dms"),
};

const OVERRIDES = {
  ANTELOPE_CLOUD_API_URL: "modules.antelope-cloud.config.apiUrl",
  ANTELOPE_CLOUD_SECRET_KEY: "modules.antelope-cloud.config.secretKey",
  ANTELOPE_CLOUD_TOKEN: "modules.antelope-cloud.config.managed.token",
  AUTH_JWT_SECRET: "modules.dms.config.auth.jwtSecret",
};

describe("Variables page of a project that configures this module from variables", () => {
  const cloud = withMockCloud();

  beforeEach(async () => {
    await writeProjectConfig(MODULES, OVERRIDES);
    cloud().setEnvironments(PROJECT, [
      {
        id: "env-development",
        name: "development",
        branch: null,
        services: ["app"],
      },
      {
        id: "env-production",
        name: "production",
        branch: "env/production",
        services: ["app"],
      },
    ]);
  });
  afterEach(removeProjectConfig);

  it("lists the variables of this module as missing only where the module runs, the environment that builds no branch", async () => {
    await connectProject(cloud());

    const missing = (await listRows())
      .filter(({ state }) => state === "missing")
      .map(({ environmentName, key }) => [environmentName, key]);

    assert.deepEqual(missing, [
      ["development", "ANTELOPE_CLOUD_API_URL"],
      ["development", "ANTELOPE_CLOUD_SECRET_KEY"],
      ["development", "ANTELOPE_CLOUD_TOKEN"],
      ["development", "AUTH_JWT_SECRET"],
      ["production", "AUTH_JWT_SECRET"],
    ]);
  });
});
