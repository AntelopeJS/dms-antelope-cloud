import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * `ajs module test` runs with the module's folder as the project folder, and
 * reads the project's modules from the `antelope.config.ts` it finds there.
 * The module has none, so the suites write one for the modules they want the
 * project to run and remove it after each test. The file is ignored by git.
 */
const CONFIG_FILE = join(process.cwd(), "antelope.config.ts");

type ProjectModule = { disabled?: boolean; config?: object } & (
  | { source: { type: "package"; package: string; version: string } }
  | { source: { type: "local"; path: string } }
);

/** A module of the project's `antelope.config.ts` that comes from npm. */
export function packageModule(name: string): ProjectModule {
  return { source: { type: "package", package: name, version: "^1.0.0" } };
}

/** A module of the project's `antelope.config.ts` that comes from a folder. */
export function localModule(path: string): ProjectModule {
  return { source: { type: "local", path } };
}

/**
 * Makes the project's `antelope.config.ts` run exactly `modules`, by module
 * key, and feed the config paths `envOverrides` names from the environment.
 */
export function writeProjectConfig(
  modules: Record<string, ProjectModule>,
  envOverrides: Record<string, string> = {},
): Promise<void> {
  return writeFile(
    CONFIG_FILE,
    `import { defineConfig } from "@antelopejs/interface-core/config";\n\nexport default defineConfig({\n  name: "dms-antelope-cloud-test-project",\n  envOverrides: ${JSON.stringify(envOverrides, null, 2)},\n  modules: ${JSON.stringify(modules, null, 2)},\n});\n`,
  );
}

/** The project's API module, answering HTTP on `port`. */
export function apiModule(port: number): ProjectModule {
  return {
    ...packageModule("@antelopejs/api"),
    config: { servers: [{ protocol: "http", port }] },
  };
}

/** Removes the project's `antelope.config.ts`, as the module has none. */
export function removeProjectConfig(): Promise<void> {
  return rm(CONFIG_FILE, { force: true });
}

/**
 * The modules the project runs in most suites: the two packages the catalog of
 * the mock cloud knows (a MongoDB module and a Redis one), and the folder of
 * the module itself.
 */
export const PROJECT_MODULES = {
  "antelope-cloud": localModule("."),
  mongodb: packageModule("@antelopejs/mongodb"),
  redis: packageModule("@antelopejs/redis"),
  postgres: packageModule("@antelopejs/postgres"),
  api: packageModule("@antelopejs/api"),
} as const;

/**
 * The variables the project reads the address of each database from, as its
 * `envOverrides` name them in most suites.
 */
const PROJECT_OVERRIDES = {
  MONGODB_URL: "modules.mongodb.config.url",
  REDIS_URL: "modules.redis.config.url",
  POSTGRES_URL: "modules.postgres.config.url",
} as const;

/** Writes `modules` and `envOverrides` as the project's configuration before each test of the suite, and removes it after. */
export function withProjectModules(
  modules: Record<string, ProjectModule> = PROJECT_MODULES,
  envOverrides: Record<string, string> = PROJECT_OVERRIDES,
): void {
  beforeEach(() => writeProjectConfig(modules, envOverrides));
  afterEach(removeProjectConfig);
}
