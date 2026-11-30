import type {
  CloudApi,
  EnvironmentResource,
  EnvironmentVariable,
} from "@antelopejs/cloud-sdk";
import { variableKeySchema } from "../variables/model";
import { moduleKeysOf, type ProjectConfig } from "../variables/project-config";

/**
 * A database of an environment, as a connection names it: one it runs, or
 * one a plan is about to create, whose `serviceId` is then not one yet.
 */
export type Database = Pick<
  EnvironmentResource,
  "serviceId" | "label" | "connectionVariable" | "module"
>;

/**
 * A variable an app service does not hold yet, which would carry a
 * database's connection string into the module the database serves.
 */
export interface Connection {
  /** The app service that gets the variable. */
  readonly serviceId: string;
  /** The variable's name: an `envOverrides` entry of the project. */
  readonly variable: string;
  /** The database whose connection variable it follows. */
  readonly database: Database;
}

/**
 * A database whose connection string no `envOverrides` entry of the project
 * carries into the module it serves.
 */
export interface Unfed {
  readonly database: Database;
  /** The config path an `envOverrides` entry has to feed, such as `modules.mongodb.config.url`. */
  readonly path: string;
  /** A name the entry could take, such as `MONGODB_URL`: the project chooses its own. */
  readonly suggestion: string;
}

/** What stands between the databases of an environment and its apps. */
export interface Connections {
  /** The variables to add, at most one of a name per service. */
  readonly missing: readonly Connection[];
  readonly unfed: readonly Unfed[];
}

/** What {@link plannedConnections} reads of an environment. */
export interface ConnectionFacts {
  /** The databases the environment runs, or is planned to run. */
  readonly resources: readonly Database[];
  /**
   * The ids of the services that may read a database: its apps, databases
   * included or not. The dashboard of the project reads none and is left
   * out.
   */
  readonly serviceIds: readonly string[];
  /** The variables its services hold. */
  readonly variables: readonly Pick<EnvironmentVariable, "serviceId" | "key">[];
}

function urlPath(key: string): string {
  return `modules.${key}.config.url`;
}

function suggestedName(key: string): string {
  return `${key.replace(/[^A-Za-z0-9]+/g, "_").toUpperCase()}_URL`;
}

/**
 * The names of the valid `envOverrides` entries that feed one of `paths`, in
 * the order the file lists them.
 */
function feeding(config: ProjectConfig, paths: readonly string[]): string[] {
  return Object.entries(config.envOverrides).flatMap(([name, fed]) =>
    variableKeySchema.safeParse(name).success &&
    fed.some((path) => paths.includes(path))
      ? [name]
      : [],
  );
}

/**
 * What connecting an environment's databases to its apps takes. A database
 * serves a module of the project; the module reads its address at
 * `modules.<key>.config.url`, and the project's `envOverrides` name the
 * variable that feeds that path. Each service of the environment that is not
 * a database is to hold that variable; one that holds a variable of that
 * name keeps it, and of two databases serving one module the first is
 * followed. A database serving a module the project does not load takes
 * nothing.
 */
export function plannedConnections(
  { resources, serviceIds, variables }: ConnectionFacts,
  config: ProjectConfig,
): Connections {
  const databases = new Set(resources.map(({ serviceId }) => serviceId));
  const apps = serviceIds.filter((id) => !databases.has(id));
  const held = new Set(
    variables.map(({ serviceId, key }) => `${serviceId} ${key}`),
  );
  const missing: Connection[] = [];
  const unfed: Unfed[] = [];
  for (const database of resources) {
    const keys =
      database.module === null ? [] : moduleKeysOf(config, database.module);
    if (keys.length === 0) continue;
    const names = feeding(config, keys.map(urlPath));
    if (names.length === 0) {
      unfed.push({
        database,
        path: urlPath(keys[0]),
        suggestion: suggestedName(keys[0]),
      });
      continue;
    }
    for (const serviceId of apps) {
      for (const variable of names) {
        if (held.has(`${serviceId} ${variable}`)) continue;
        held.add(`${serviceId} ${variable}`);
        missing.push({ serviceId, variable, database });
      }
    }
  }
  return { missing, unfed };
}

/**
 * Adds each missing variable to its service: it follows the connection
 * variable its database publishes, so AntelopeJS Cloud keeps its value, which
 * never reaches this server.
 *
 * @throws The `CloudApiError` of a variable AntelopeJS Cloud refuses
 */
export async function connect(
  api: CloudApi,
  missing: readonly Connection[],
): Promise<void> {
  for (const { serviceId, variable, database } of missing) {
    await api.followPublishedValue(serviceId, variable, {
      serviceId: database.serviceId,
      publishedKey: database.connectionVariable,
    });
  }
}
