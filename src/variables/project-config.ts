import { access, readdir, readFile, stat } from "node:fs/promises";
import { ConfigLoader } from "@antelopejs/core";
import { GetRuntimeInfo } from "@antelopejs/interface-core/runtime";
import { z } from "zod";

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

const TEMPLATE_OPENING = "${";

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
 * config leaf named like a secret, holding a non-empty string written in the
 * file, with no `envOverrides` entry for its path. A finding names the path
 * only, never the value.
 *
 * @param environmentValues The values of the process's environment variables:
 *   a leaf holding one of them, or a `${…}` template, is read at run time and
 *   is not written in the file.
 */
export function hardcodedSecrets(
  config: ProjectConfig,
  environmentValues: ReadonlySet<string>,
): HardcodedSecret[] {
  const overridden = new Set(Object.values(config.envOverrides).flat());
  return Object.entries(config.modules).flatMap(([name, module]) =>
    textLeaves(module.config, `modules.${name}.config`, "config")
      .filter(
        ({ path, key, text }) =>
          text !== "" &&
          !text.includes(TEMPLATE_OPENING) &&
          !environmentValues.has(text) &&
          SECRET_NAMES.some((pattern) => pattern.test(key)) &&
          !overridden.has(path),
      )
      .map(({ path, key }) => ({
        path,
        variable: upperSnake(`${name}_${key}`),
      })),
  );
}

/** The values of this process's environment variables, which a config file may read. */
export function environmentValues(): ReadonlySet<string> {
  return new Set(
    Object.values(process.env).filter(
      (value): value is string => value !== undefined && value !== "",
    ),
  );
}

const refuseWrite = (): Promise<never> =>
  Promise.reject(new Error("The Variables page never writes the project"));

const projectFiles: ConstructorParameters<typeof ConfigLoader>[0] = {
  readFile: (path) => readFile(path),
  readFileString: (path, encoding = "utf8") => readFile(path, encoding),
  readdir: (path) => readdir(path),
  stat: (path) => stat(path),
  access: (path) => access(path),
  exists: (path) =>
    access(path).then(
      () => true,
      () => false,
    ),
  writeFile: refuseWrite,
  mkdir: refuseWrite,
  rm: refuseWrite,
  copyFile: refuseWrite,
  rename: refuseWrite,
};

async function loadProjectConfig(): Promise<ProjectConfig> {
  try {
    const { projectPath } = await GetRuntimeInfo();
    return parseProjectConfig(
      await new ConfigLoader(projectFiles).load(
        projectPath,
        undefined,
        undefined,
        () => undefined,
      ),
    );
  } catch {
    return NO_CONFIG;
  }
}

let cached:
  | { readonly at: number; readonly config: Promise<ProjectConfig> }
  | undefined;

/**
 * The running project's config as its file sets it, before any environment
 * variable overrides it, read again after 30 s. A missing or unreadable file
 * reads as a config without modules nor `envOverrides`.
 */
export function readProjectConfig(): Promise<ProjectConfig> {
  const now = Date.now();
  if (!cached || now - cached.at >= CACHE_MS) {
    cached = { at: now, config: loadProjectConfig() };
  }
  return cached.config;
}
