import assert from "node:assert/strict";
import { basename } from "node:path";
import { Logging } from "@antelopejs/interface-core/logging";
import logEvents, {
  type Log,
} from "@antelopejs/interface-core/logging/listener";
import { cloudSettings, configureCloudModule } from "../../config";
import {
  isCloudModuleConfigured,
  NOT_CONFIGURED_NOTICE,
} from "../../configured";
import { frontendModule } from "../../frontend-module";
import { construct, start, stop } from "../../index";

const SECRET_KEY = "a-secret-key-of-thirty-two-chars";
const TOO_SHORT = SECRET_KEY.slice(1);
const NOT_PARSED = /not parsed yet/;

/** What an unset `secretKey` looks like in a project's configuration. */
const WITHOUT_A_KEY = [
  ["no option at all", {}],
  ["an undefined key", { secretKey: undefined }],
  ["an empty key, as an unset variable reads", { secretKey: "" }],
] as const;

/**
 * Files only the configured module loads: its lifecycle, which declares the
 * module's table on import, and its first page, which registers the module.
 */
const CONFIGURED_ONLY = ["../../lifecycle", "../../pages/navigation"].map(
  (id) => require.resolve(id),
);

function loadedOfTheConfiguredModule(): string[] {
  return CONFIGURED_ONLY.filter((path) =>
    Object.prototype.hasOwnProperty.call(require.cache, path),
  ).map((path) => basename(path));
}

async function logsOf(run: () => Promise<void>): Promise<Log[]> {
  const logs: Log[] = [];
  const keep = (log: Log): void => {
    logs.push(log);
  };
  logEvents.register(keep);
  try {
    await run();
  } finally {
    logEvents.unregister(keep);
  }
  return logs;
}

describe("a project that gives the module no secretKey", () => {
  for (const [label, config] of WITHOUT_A_KEY) {
    it(`is not configured with ${label}`, () => {
      assert.equal(isCloudModuleConfigured(config), false);
      assert.equal(configureCloudModule(config), false);
      assert.throws(() => cloudSettings(), NOT_PARSED);
      assert.equal(frontendModule(config), undefined);
    });

    it(`starts and stops without loading the module's pages or its table, with ${label}`, async () => {
      const logs = await logsOf(async () => {
        await construct(config);
        await start();
        stop();
      });

      assert.deepEqual(loadedOfTheConfiguredModule(), []);
      assert.throws(() => cloudSettings(), NOT_PARSED);
      assert.deepEqual(
        logs
          .filter((log) => log.channel === "antelope-cloud")
          .map((log) => [log.levelId, log.args]),
        [[Logging.Level.INFO, [NOT_CONFIGURED_NOTICE]]],
      );
    });
  }

  it("gets no frontend when the dashboard's build has no configuration for the module", () => {
    assert.equal(frontendModule(), undefined);
    assert.equal(frontendModule(null), undefined);
  });

  it("is told why, and that a deployed instance is meant to run without it", () => {
    assert.match(NOT_CONFIGURED_NOTICE, /No secretKey is configured/);
    assert.match(NOT_CONFIGURED_NOTICE, /expected on a deployed instance/);
  });
});

describe("a project that gives the module a secretKey", () => {
  it("is refused at startup when the key is shorter than 32 characters, not left idle", async () => {
    assert.equal(isCloudModuleConfigured({ secretKey: TOO_SHORT }), true);
    assert.throws(
      () => configureCloudModule({ secretKey: TOO_SHORT }),
      /secretKey/,
    );
    await assert.rejects(construct({ secretKey: TOO_SHORT }), /secretKey/);
    assert.deepEqual(loadedOfTheConfiguredModule(), []);
  });

  it("keeps its parsed options and gets the module's frontend", () => {
    try {
      assert.equal(configureCloudModule({ secretKey: SECRET_KEY }), true);
      assert.equal(
        cloudSettings().apiUrl.href,
        "https://api.antelopejs.cloud/",
      );
    } finally {
      configureCloudModule({});
    }

    const registration = frontendModule({ secretKey: SECRET_KEY });
    assert.equal(
      registration?.name,
      "@antelopejs/dms-antelope-cloud-frontend-vue",
    );
    assert.deepEqual(registration?.renderer, { name: "vue", version: "3" });
    assert.equal(basename(registration?.sourcePath ?? ""), "frontend-vue");
  });
});
