import assert from "node:assert/strict";
import {
  feedsOf,
  hardcodedSecrets,
  parseProjectConfig,
} from "../../variables/project-config";

const PLAYGROUND_LIKE = {
  modules: {
    "antelope-cloud": {
      source: { type: "local", path: ".." },
      config: { apiUrl: undefined, secretKey: "playground-only-key" },
    },
    dms: {
      config: {
        clientBaseUrl: "http://localhost:3001",
        auth: { jwtSecret: "dev", signInCountry: { database: false } },
      },
    },
    "auth-jwt": { config: { secret: "dev" } },
    mongodb: { config: { url: "mongodb://127.0.0.1:27017" } },
    api: { config: { servers: [{ protocol: "http", port: 5010 }] } },
  },
};

const NO_ENVIRONMENT: ReadonlySet<string> = new Set();

describe("project config", () => {
  it("names no secret the config reads from the environment or from a template", () => {
    const config = parseProjectConfig({
      modules: {
        "auth-jwt": { config: { secret: "sk_from_the_environment" } },
        dms: { config: { auth: { jwtSecret: "${@vault.JWT_SECRET}" } } },
        stripe: { config: { apiKey: "sk_written_in_the_file" } },
      },
    });

    assert.deepEqual(
      hardcodedSecrets(config, new Set(["sk_from_the_environment"])),
      [{ path: "modules.stripe.config.apiKey", variable: "STRIPE_API_KEY" }],
    );
  });

  it("finds the secrets a config file sets for every environment, named in upper snake case", () => {
    assert.deepEqual(
      hardcodedSecrets(parseProjectConfig(PLAYGROUND_LIKE), NO_ENVIRONMENT),
      [
        {
          path: "modules.antelope-cloud.config.secretKey",
          variable: "ANTELOPE_CLOUD_SECRET_KEY",
        },
        {
          path: "modules.dms.config.auth.jwtSecret",
          variable: "DMS_JWT_SECRET",
        },
        { path: "modules.auth-jwt.config.secret", variable: "AUTH_JWT_SECRET" },
      ],
    );
  });

  it("skips a secret envOverrides takes over, one that is empty, and one that is not a string", () => {
    const config = parseProjectConfig({
      modules: {
        dms: { config: { auth: { jwtSecret: "dev" } } },
        stripe: {
          config: {
            apiKey: "",
            privateKey: 42,
            webhookToken: { nested: false },
            secretPassword: ["in", "a", "list"],
            passwd: "hunter2",
          },
        },
      },
      envOverrides: { DMS_JWT_SECRET: "modules.dms.config.auth.jwtSecret" },
    });

    assert.deepEqual(hardcodedSecrets(config, NO_ENVIRONMENT), [
      { path: "modules.stripe.config.passwd", variable: "STRIPE_PASSWD" },
    ]);
  });

  it("finds a secret inside a list, at its index", () => {
    const config = parseProjectConfig({
      modules: { api: { config: { servers: [{ tlsPassword: "x" }] } } },
    });

    assert.deepEqual(hardcodedSecrets(config, NO_ENVIRONMENT), [
      {
        path: "modules.api.config.servers.0.tlsPassword",
        variable: "API_TLS_PASSWORD",
      },
    ]);
  });

  it("maps each envOverrides key to the paths it feeds, one path or several", () => {
    const config = parseProjectConfig({
      modules: {},
      envOverrides: {
        MONGODB_URL: "modules.mongodb.config.url",
        DMS_SECRET: ["modules.dms.config.a", "modules.dms.config.b"],
      },
    });

    assert.deepEqual(
      [...feedsOf(config.envOverrides)],
      [
        ["MONGODB_URL", ["modules.mongodb.config.url"]],
        ["DMS_SECRET", ["modules.dms.config.a", "modules.dms.config.b"]],
      ],
    );
  });

  it("reads a config it cannot parse as one without modules nor envOverrides", () => {
    assert.deepEqual(parseProjectConfig("not a config"), {
      modules: {},
      envOverrides: {},
    });
  });
});
