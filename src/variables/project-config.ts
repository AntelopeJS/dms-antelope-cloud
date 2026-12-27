import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { GetRuntimeInfo } from "@antelopejs/interface-core/runtime";
import { z } from "zod";
import { variableKeySchema } from "./model";

type ConfigNode =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "number"; readonly value: number }
  | {
      readonly kind: "branch";
      readonly entries: readonly (readonly [string, ConfigNode])[];
    }
  | { readonly kind: "other" };

const configNodeSchema: z.ZodType<ConfigNode, z.ZodTypeDef, unknown> = z.lazy(
  () =>
    z.union([
      z.string().transform((text): ConfigNode => ({ kind: "text", text })),
      z.number().transform((value): ConfigNode => ({ kind: "number", value })),
      z
        .union([z.array(configNodeSchema), z.record(configNodeSchema)])
        .transform((branch): ConfigNode => ({
          kind: "branch",
          entries: Object.entries(branch),
        })),
      z.unknown().transform((): ConfigNode => ({ kind: "other" })),
    ]),
);

const moduleSchema = z
  .object({
    config: configNodeSchema,
    source: z.object({ package: z.string().optional() }).optional(),
  })
  .transform(({ config, source }) => ({
    config,
    package: source?.package ?? null,
  }));

const projectConfigSchema = z.object({
  modules: z.record(moduleSchema),
  envOverrides: z
    .record(
      z.union([z.string().transform((path) => [path]), z.array(z.string())]),
    )
    .default({}),
});

export type ProjectConfig = z.infer<typeof projectConfigSchema>;

export interface HardcodedSecret {
  /** Its config path, such as `modules.dms.config.auth.jwtSecret`. */
  readonly path: string;
  /**
   * The `envOverrides` name suggested for it, such as `DMS_JWT_SECRET`: one
   * the config does not use yet, and no other finding suggests.
   */
  readonly variable: string;
}

const CONFIG_VAR_TEMPLATE = /\$\{@[^}]+\}/;

const NO_CONFIG: ProjectConfig = { modules: {}, envOverrides: {} };

const CACHE_MS = 30_000;

const SECRET_NAMES = [
  /(secret|password|passwd|api_?key|private_?key|token)$/i,
  /^secret/i,
];

/**
 * Reads a project config as `ConfigLoader` loads it, `{ modules, envOverrides }`;
 * one it cannot read is a config without modules nor `envOverrides`.
 */
export function parseProjectConfig(
  config: Parameters<typeof projectConfigSchema.parse>[0],
): ProjectConfig {
  return projectConfigSchema.catch(NO_CONFIG).parse(config);
}

export function feedsOf(
  envOverrides: ProjectConfig["envOverrides"],
): ReadonlyMap<string, readonly string[]> {
  return new Map(Object.entries(envOverrides));
}

const API_PACKAGE = "@antelopejs/api";
const HTTP = "http";

function childOf(
  node: ConfigNode | undefined,
  key: string,
): ConfigNode | undefined {
  if (node?.kind !== "branch") return undefined;
  return node.entries.find(([name]) => name === key)?.[1];
}

function httpPortOf(server: ConfigNode): number | null {
  const protocol = childOf(server, "protocol");
  const port = childOf(server, "port");
  const isHttp = protocol?.kind === "text" && protocol.text === HTTP;
  return isHttp && port?.kind === "number" ? port.value : null;
}

/**
 * The keys of the modules a config loads from the npm package `name`, in the
 * order the file lists them.
 */
export function moduleKeysOf(config: ProjectConfig, name: string): string[] {
  return Object.entries(config.modules).flatMap(([key, module]) =>
    module.package === name ? [key] : [],
  );
}

/** The npm package of this module. */
const OWN_PACKAGE = "@antelopejs/dms-antelope-cloud";

/**
 * The `envOverrides` variables an environment does not need: those that
 * feed only the config of this module, when the environment builds a branch.
 * The module runs only where its `secretKey` is set, which is a development
 * environment, and such an environment builds no branch of its own.
 *
 * @param branch The branch the environment builds, `null` for none
 */
export function unneededVariables(
  config: ProjectConfig,
  branch: string | null,
): ReadonlySet<string> {
  if (branch === null) return new Set();
  const prefixes = moduleKeysOf(config, OWN_PACKAGE).map(
    (key) => `modules.${key}.config.`,
  );
  return new Set(
    Object.entries(config.envOverrides).flatMap(([name, paths]) =>
      paths.length > 0 &&
      paths.every((path) => prefixes.some((prefix) => path.startsWith(prefix)))
        ? [name]
        : [],
    ),
  );
}

/**
 * The port the project's API answers on: the first `http` server of its
 * `@antelopejs/api` module, as `servers: [{ protocol: "http", port }]`
 * declares it. `null` when the config loads no such module, the module opens
 * no `http` server, or its port is not a number written in the file.
 */
export function apiHttpPort(config: ProjectConfig): number | null {
  for (const key of moduleKeysOf(config, API_PACKAGE)) {
    const servers = childOf(config.modules[key]?.config, "servers");
    if (servers?.kind !== "branch") continue;
    for (const [, server] of servers.entries) {
      const port = httpPortOf(server);
      if (port !== null) return port;
    }
  }
  return null;
}

function upperSnake(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .replace(/^(?=\d)/, "_")
    .toUpperCase();
}

/** The first of `names` that is not taken, or the last one numbered from 2. */
function freeName(
  names: readonly [string, string],
  taken: ReadonlySet<string>,
): string {
  const free = names.find((name) => !taken.has(name));
  if (free !== undefined) return free;
  let number = 2;
  while (taken.has(`${names[1]}_${number}`)) number += 1;
  return `${names[1]}_${number}`;
}

interface TextLeaf {
  readonly path: string;
  readonly key: string;
  readonly text: string;
}

function textLeaves(node: ConfigNode, path: string, key: string): TextLeaf[] {
  if (node.kind === "branch") {
    return node.entries.flatMap(([child, item]) =>
      textLeaves(item, `${path}.${child}`, child),
    );
  }
  return node.kind === "text" ? [{ path, key, text: node.text }] : [];
}

/**
 * The secrets the config file sets for every environment at once: a module
 * config leaf named like a secret, holding a non-empty string that is not a
 * `${@module.KEY}` template, whose path no valid `envOverrides` name feeds. A
 * finding names the path only, never the value.
 *
 * @param config The config as {@link loadFileConfig} reads it, with no
 *   environment, so a value read from an environment variable is absent.
 */
export function hardcodedSecrets(config: ProjectConfig): HardcodedSecret[] {
  const overridden = new Set(
    Object.entries(config.envOverrides)
      .filter(([name]) => variableKeySchema.safeParse(name).success)
      .flatMap(([, paths]) => paths),
  );
  const taken = new Set(Object.keys(config.envOverrides));
  return Object.entries(config.modules).flatMap(([name, module]) => {
    const root = `modules.${name}.config`;
    return textLeaves(module.config, root, "config")
      .filter(
        ({ path, key, text }) =>
          text !== "" &&
          !CONFIG_VAR_TEMPLATE.test(text) &&
          SECRET_NAMES.some((pattern) => pattern.test(key)) &&
          !overridden.has(path),
      )
      .map(({ path, key }) => {
        const variable = freeName(
          [
            upperSnake(`${name}_${key}`),
            upperSnake(`${name}${path.slice(root.length)}`),
          ],
          taken,
        );
        taken.add(variable);
        return { path, variable };
      });
  });
}

const READ_TIMEOUT_MS = 15_000;

const READER = `
const [corePath, projectPath] = process.argv.slice(1);
const { access, readdir, readFile, stat } = require("node:fs/promises");
const refuse = () => Promise.reject(new Error("read only"));
const seen = Object.assign(Object.create(null), { JITI_FS_CACHE: "false" });
process.env = new Proxy({}, {
  get: (_target, name) => seen[name],
  set: () => true,
  has: (_target, name) => name in seen,
  deleteProperty: () => true,
  defineProperty: () => true,
  ownKeys: () => [],
  getOwnPropertyDescriptor: () => undefined,
});
const files = {
  readFile: (path) => readFile(path),
  readFileString: (path, encoding = "utf8") => readFile(path, encoding),
  readdir, stat, access,
  exists: (path) => access(path).then(() => true, () => false),
  writeFile: refuse, mkdir: refuse, rm: refuse, copyFile: refuse, rename: refuse,
};
process.on("disconnect", () => process.exit(1));
setTimeout(() => process.exit(1), ${READ_TIMEOUT_MS});
const asText = (_key, value) =>
  typeof value === "bigint" ? value.toString() : value;
const { ConfigLoader } = require(corePath);
new ConfigLoader(files)
  .load(projectPath, undefined, undefined, () => undefined)
  .then((config) =>
    process.send(JSON.stringify(config, asText), () => process.exit(0)),
  )
  .catch(() => process.exit(1));
`;

const loadedMessageSchema = z
  .string()
  .transform((text, context): ProjectConfig => {
    try {
      return parseProjectConfig(JSON.parse(text));
    } catch {
      context.addIssue({ code: z.ZodIssueCode.custom });
      return z.NEVER;
    }
  })
  .catch(NO_CONFIG);

/**
 * Loads the project config in a child process that sees no environment
 * variable: a value the file reads from one, or from a `.env` file, is
 * absent, so every value left was written in the file. Nothing the config
 * prints is read. Resolves to a config without modules nor `envOverrides`
 * when the file is missing, throws, needs an environment variable to load,
 * or takes longer than 15 s; the child is then killed, and it exits on its
 * own once this process is gone.
 *
 * The one variable the child does see is `JITI_FS_CACHE=false`. Without it
 * the config loader of core 1.23 keeps a transpiled copy of the file under
 * the temporary directory, which the missing environment turns into an
 * `undefined` folder of the project on Windows. The child writes nothing.
 */
export function loadFileConfig(projectPath: string): Promise<ProjectConfig> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ["-e", READER, require.resolve("@antelopejs/core"), projectPath],
      {
        env: {},
        stdio: ["ignore", "ignore", "ignore", "ipc"],
        timeout: READ_TIMEOUT_MS,
        killSignal: "SIGKILL",
      },
    );
    const settle = (config: ProjectConfig): void => {
      resolve(config);
      child.kill("SIGKILL");
    };
    child.once("message", (message) =>
      settle(loadedMessageSchema.parse(message)),
    );
    child.once("error", () => settle(NO_CONFIG));
    child.once("exit", () => settle(NO_CONFIG));
  });
}

const CONFIG_FILE = "antelope.config.ts";
const NO_FILE = "none";

/** What tells one state of the project's config file from another: when it was written, and its size. */
async function fileStamp(projectPath: string): Promise<string> {
  try {
    const { mtimeMs, size } = await stat(join(projectPath, CONFIG_FILE));
    return `${mtimeMs}:${size}`;
  } catch {
    return NO_FILE;
  }
}

let cached:
  | {
      readonly at: number;
      readonly stamp: string;
      readonly config: Promise<ProjectConfig>;
    }
  | undefined;

async function readRunningProjectConfig(): Promise<ProjectConfig> {
  const { projectPath } = await GetRuntimeInfo();
  const stamp = await fileStamp(projectPath);
  const now = Date.now();
  if (!cached || cached.stamp !== stamp || now - cached.at >= CACHE_MS) {
    cached = { at: now, stamp, config: loadFileConfig(projectPath) };
  }
  return cached.config;
}

/**
 * The running project's config as {@link loadFileConfig} reads it, read
 * again once its file was written since the last read, so a page shows and a
 * write acts on the file as it is, and after 30 s in any case, for what the
 * file loads from elsewhere. A missing or unreadable file reads as a config
 * without modules nor `envOverrides`.
 */
export async function readProjectConfig(): Promise<ProjectConfig> {
  try {
    return await readRunningProjectConfig();
  } catch {
    return NO_CONFIG;
  }
}
