import assert from "node:assert/strict";
import childProcess, { type SpawnOptions } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { mock } from "node:test";
import {
  apiHttpPort,
  feedsOf,
  hardcodedSecrets,
  loadFileConfig,
  moduleKeysOf,
  parseProjectConfig,
  unneededVariables,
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

describe("project config", () => {
  it("names a literal holding ${ but no config-var template", () => {
    const config = parseProjectConfig({
      modules: {
        dms: { config: { auth: { jwtSecret: "${@vault.JWT_SECRET}" } } },
        stripe: { config: { apiKey: "sk_live_Ab${9z" } },
      },
    });

    assert.deepEqual(hardcodedSecrets(config), [
      { path: "modules.stripe.config.apiKey", variable: "STRIPE_API_KEY" },
    ]);
  });

  it("names a secret whose only envOverrides name no variable can carry", () => {
    const config = parseProjectConfig({
      modules: { dms: { config: { auth: { jwtSecret: "written" } } } },
      envOverrides: { "DMS-JWT-SECRET": "modules.dms.config.auth.jwtSecret" },
    });

    assert.deepEqual(hardcodedSecrets(config), [
      { path: "modules.dms.config.auth.jwtSecret", variable: "DMS_JWT_SECRET" },
    ]);
  });

  it("finds the secrets a config file sets for every environment, named in upper snake case", () => {
    assert.deepEqual(hardcodedSecrets(parseProjectConfig(PLAYGROUND_LIKE)), [
      {
        path: "modules.antelope-cloud.config.secretKey",
        variable: "ANTELOPE_CLOUD_SECRET_KEY",
      },
      {
        path: "modules.dms.config.auth.jwtSecret",
        variable: "DMS_JWT_SECRET",
      },
      { path: "modules.auth-jwt.config.secret", variable: "AUTH_JWT_SECRET" },
    ]);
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

    assert.deepEqual(hardcodedSecrets(config), [
      { path: "modules.stripe.config.passwd", variable: "STRIPE_PASSWD" },
    ]);
  });

  it("finds a secret inside a list, at its index", () => {
    const config = parseProjectConfig({
      modules: { api: { config: { servers: [{ tlsPassword: "x" }] } } },
    });

    assert.deepEqual(hardcodedSecrets(config), [
      {
        path: "modules.api.config.servers.0.tlsPassword",
        variable: "API_TLS_PASSWORD",
      },
    ]);
  });

  it("suggests a name of its own for each secret, one the config does not use and a variable can carry", () => {
    const config = parseProjectConfig({
      modules: {
        oauth: {
          config: {
            google: { clientSecret: "g" },
            github: { clientSecret: "h" },
          },
        },
        mail: { config: { password: "p" } },
        "2fa": { config: { secret: "s" } },
      },
      envOverrides: { MAIL_PASSWORD: "modules.mail.config.fallback" },
    });

    assert.deepEqual(hardcodedSecrets(config), [
      {
        path: "modules.oauth.config.google.clientSecret",
        variable: "OAUTH_CLIENT_SECRET",
      },
      {
        path: "modules.oauth.config.github.clientSecret",
        variable: "OAUTH_GITHUB_CLIENT_SECRET",
      },
      { path: "modules.mail.config.password", variable: "MAIL_PASSWORD_2" },
      { path: "modules.2fa.config.secret", variable: "_2FA_SECRET" },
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

const API_SOURCE = { type: "package", package: "@antelopejs/api" };

describe("the port the project's API answers on", () => {
  it("is the first http server of the module loaded from @antelopejs/api, whatever key the file gives it", () => {
    const config = parseProjectConfig({
      modules: {
        api: { source: { type: "package", package: "@acme/api" } },
        gateway: {
          source: API_SOURCE,
          config: {
            servers: [
              { protocol: "https", port: 5443 },
              { protocol: "http", port: 5010 },
              { protocol: "http", port: 5011 },
            ],
          },
        },
      },
    });

    assert.equal(apiHttpPort(config), 5010);
  });

  for (const [title, modules] of [
    ["the config loads no @antelopejs/api", { api: { config: {} } }],
    ["the API opens no server", { api: { source: API_SOURCE, config: {} } }],
    [
      "the API serves https only",
      {
        api: {
          source: API_SOURCE,
          config: { servers: [{ protocol: "https", port: 5443 }] },
        },
      },
    ],
    [
      "the port is not a number written in the file",
      {
        api: {
          source: API_SOURCE,
          config: { servers: [{ protocol: "http", port: "5010" }] },
        },
      },
    ],
  ] as const) {
    it(`is unknown when ${title}`, () => {
      assert.equal(apiHttpPort(parseProjectConfig({ modules })), null);
    });
  }

  it("names the keys of the modules loaded from a package, in file order", () => {
    const config = parseProjectConfig({
      modules: {
        cache: { source: { type: "package", package: "@antelopejs/redis" } },
        local: { source: { type: "local", path: "." } },
        sessions: { source: { type: "package", package: "@antelopejs/redis" } },
      },
    });

    assert.deepEqual(moduleKeysOf(config, "@antelopejs/redis"), [
      "cache",
      "sessions",
    ]);
  });
});

const HANG_TEST_MS = 30_000;

function appConfig(prelude: string, config: string): string {
  return `${prelude}
export default {
  name: "config-file-test",
  modules: {
    app: {
      source: { type: "package", package: "app", version: "1.0.0" },
      config: ${config},
    },
  },
};
`;
}

async function hardcodedIn(source: string): Promise<string[]> {
  const project = await mkdtemp(join(tmpdir(), "antelope-cloud-config-"));
  try {
    await writeFile(join(project, "antelope.config.ts"), source);
    return hardcodedSecrets(await loadFileConfig(project)).map(
      ({ path }) => path,
    );
  } finally {
    await rm(project, { recursive: true, force: true });
  }
}

/**
 * Where a transpiled copy of the config can land: the temporary directory,
 * the working directory's own cache, or the folder a missing environment
 * names on Windows.
 */
const CACHE_DIRECTORIES = [
  join(tmpdir(), "jiti"),
  join(process.cwd(), "node_modules", ".cache", "jiti"),
  join(process.cwd(), "undefined", "temp", "jiti"),
];

async function cachedCopiesOf(project: string): Promise<string[]> {
  const listed = await Promise.all(
    CACHE_DIRECTORIES.map((directory) =>
      readdir(directory).catch((): string[] => []),
    ),
  );
  return listed.flat().filter((name) => name.startsWith(basename(project)));
}

describe("project config file", function () {
  this.timeout(HANG_TEST_MS);
  afterEach(() => mock.restoreAll());

  it("writes nothing while it reads the config, not even a transpiled copy", async () => {
    const project = await mkdtemp(join(tmpdir(), "antelope-cloud-config-"));
    try {
      await writeFile(
        join(project, "antelope.config.ts"),
        appConfig("", `{ secret: "written" }`),
      );

      const config = await loadFileConfig(project);

      assert.deepEqual(
        hardcodedSecrets(config).map(({ path }) => path),
        ["modules.app.config.secret"],
      );
      assert.deepEqual(
        await cachedCopiesOf(project),
        [],
        "the reader is read only: no copy of the config may be left behind",
      );
    } finally {
      await rm(project, { recursive: true, force: true });
    }
  });

  it("names the secrets of a config holding a value JSON cannot carry", async () => {
    assert.deepEqual(
      await hardcodedIn(appConfig("", `{ secret: "written", maxBytes: 10n }`)),
      ["modules.app.config.secret"],
    );
  });

  it("gives up on a config that never finishes loading, even one that ignores SIGTERM", async function () {
    this.timeout(10_000);
    const { spawn } = childProcess;
    mock.method(
      childProcess,
      "spawn",
      (command: string, args: string[], options: SpawnOptions) =>
        spawn(command, args, {
          ...options,
          timeout: (options.timeout ?? 0) / 10,
        }),
    );

    assert.deepEqual(
      await hardcodedIn(
        appConfig(
          `process.on("SIGTERM", () => {});
await new Promise(() => setInterval(() => {}, 1000));`,
          `{ secret: "written" }`,
        ),
      ),
      [],
    );
  });

  it("names only the secrets written in the file, not those read from the environment or a .env file", async () => {
    const project = await mkdtemp(join(tmpdir(), "antelope-cloud-config-"));
    process.env.ANTELOPE_CLOUD_TEST_SECRET = "sk_from_the_environment";
    try {
      await writeFile(join(project, ".env"), "FROM_DOTENV=sk_from_dotenv\n");
      await writeFile(
        join(project, "antelope.config.ts"),
        `export default {
  name: "secrets-from-the-environment",
  modules: {
    app: {
      source: { type: "package", package: "app", version: "1.0.0" },
      config: {
        fallbackSecret: process.env.ANTELOPE_CLOUD_TEST_SECRET ?? "dev",
        secret: process.env.ANTELOPE_CLOUD_TEST_SECRET,
        privateKey: process.env.ANTELOPE_CLOUD_TEST_SECRET?.replace(/_/g, "-"),
        apiToken: process.env.FROM_DOTENV,
      },
    },
  },
};
`,
      );

      assert.deepEqual(hardcodedSecrets(await loadFileConfig(project)), [
        {
          path: "modules.app.config.fallbackSecret",
          variable: "APP_FALLBACK_SECRET",
        },
      ]);
    } finally {
      delete process.env.ANTELOPE_CLOUD_TEST_SECRET;
      await rm(project, { recursive: true, force: true });
    }
  });

  it("leaves out of an environment that builds a branch the variables that feed only this module's config", () => {
    const config = parseProjectConfig({
      modules: {
        cloud: {
          source: {
            type: "package",
            package: "@antelopejs/dms-antelope-cloud",
          },
          config: {},
        },
        dms: { source: { type: "package", package: "@antelopejs/dms" } },
      },
      envOverrides: {
        CLOUD_SECRET: "modules.cloud.config.secretKey",
        CLOUD_AND_DMS: ["modules.cloud.config.apiUrl", "modules.dms.config.x"],
        DMS_SECRET: "modules.dms.config.auth.jwtSecret",
        NOT_A_MODULE: "somewhere.else",
      },
    });

    assert.deepEqual(
      [...unneededVariables(config, "env/production")],
      ["CLOUD_SECRET"],
    );
    assert.deepEqual([...unneededVariables(config, null)], []);
  });
});
