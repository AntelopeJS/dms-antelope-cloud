import { spawn } from "node:child_process";
import { GetRuntimeInfo } from "@antelopejs/interface-core/runtime";
import { z } from "zod";
import { variableKeySchema } from "./model";

type ConfigNode =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "branch";
      readonly entries: readonly (readonly [string, ConfigNode])[];
    }
  | { readonly kind: "other" };

const configNodeSchema: z.ZodType<ConfigNode, z.ZodTypeDef, unknown> = z.lazy(
  () =>
    z.union([
      z.string().transform((text): ConfigNode => ({ kind: "text", text })),
      z
        .union([z.array(configNodeSchema), z.record(configNodeSchema)])
        .transform((branch): ConfigNode => ({
          kind: "branch",
          entries: Object.entries(branch),
        })),
      z.unknown().transform((): ConfigNode => ({ kind: "other" })),
    ]),
);

const projectConfigSchema = z.object({
  modules: z.record(z.object({ config: configNodeSchema })),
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
  /** The `envOverrides` name suggested for it, such as `DMS_JWT_SECRET`. */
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
export function parseProjectConfig(config: unknown): ProjectConfig {
  return projectConfigSchema.catch(NO_CONFIG).parse(config);
}

export function feedsOf(
  envOverrides: ProjectConfig["envOverrides"],
): ReadonlyMap<string, readonly string[]> {
  return new Map(Object.entries(envOverrides));
}

function upperSnake(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .toUpperCase();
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
  return Object.entries(config.modules).flatMap(([name, module]) =>
    textLeaves(module.config, `modules.${name}.config`, "config")
      .filter(
        ({ path, key, text }) =>
          text !== "" &&
          !CONFIG_VAR_TEMPLATE.test(text) &&
          SECRET_NAMES.some((pattern) => pattern.test(key)) &&
          !overridden.has(path),
      )
      .map(({ path, key }) => ({
        path,
        variable: upperSnake(`${name}_${key}`),
      })),
  );
}

const READ_TIMEOUT_MS = 15_000;

const READER = `
const [corePath, projectPath] = process.argv.slice(1);
const { access, readdir, readFile, stat } = require("node:fs/promises");
const refuse = () => Promise.reject(new Error("read only"));
process.env = new Proxy({}, {
  get: () => undefined,
  set: () => true,
  has: () => false,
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

async function loadProjectConfig(): Promise<ProjectConfig> {
  try {
    const { projectPath } = await GetRuntimeInfo();
    return await loadFileConfig(projectPath);
  } catch {
    return NO_CONFIG;
  }
}

let cached:
  | { readonly at: number; readonly config: Promise<ProjectConfig> }
  | undefined;

/**
 * The running project's config as {@link loadFileConfig} reads it, read
 * again after 30 s. A missing or unreadable file
 * reads as a config without modules nor `envOverrides`.
 */
export function readProjectConfig(): Promise<ProjectConfig> {
  const now = Date.now();
  if (!cached || now - cached.at >= CACHE_MS) {
    cached = { at: now, config: loadProjectConfig() };
  }
  return cached.config;
}
