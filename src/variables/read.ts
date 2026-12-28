import type { CloudApi } from "@antelopejs/cloud-sdk";
import { type CloudRead, readCloud } from "../connection/cloud";
import type { CurrentConnection } from "../connection/current";
import { readDashboardBuild } from "../dashboard/dockerfile";
import { rolesAmong, type ServiceRoles } from "../environments/roles";
import { plannedConnections } from "../resources/connect";
import {
  type DecidedFacts,
  type DecidedPlan,
  type DecidedService,
  planDecided,
} from "./decided";
import {
  type CloudEnvironment,
  deriveRows,
  type EnvironmentVariables,
  type VariableRow,
} from "./model";
import {
  feedsOf,
  type ProjectConfig,
  readProjectConfig,
  unneededVariables,
} from "./project-config";

/** What AntelopeJS Cloud can decide for an environment of the project. */
export interface EnvironmentDecided {
  readonly environmentId: string;
  readonly environmentName: string;
  readonly plan: DecidedPlan;
}

/**
 * What the Variables page can show: why it shows nothing (`disconnected`, no
 * project chosen, a cloud failure), or the project's environments, their
 * rows, and what AntelopeJS Cloud can decide for each.
 */
export type VariablesRead =
  | { readonly kind: "disconnected" }
  | { readonly kind: "no_project" }
  | Exclude<CloudRead<never>, { kind: "ok" }>
  | {
      readonly kind: "ok";
      readonly environments: readonly CloudEnvironment[];
      readonly rows: readonly VariableRow[];
      readonly decided: readonly EnvironmentDecided[];
    };

/** Why the page cannot read the project. */
export type Unread = Exclude<VariablesRead, { kind: "ok" }>;

/** What a read of part of the page gives: `T`, or why there is none. */
export type PartRead<T> = Unread | ({ readonly kind: "ok" } & T);

/** The environments of the project, and what runs in each. */
export interface ReadEnvironments {
  readonly environments: readonly CloudEnvironment[];
}

/** Environments of the project and rows of theirs. */
export interface ReadRows extends ReadEnvironments {
  readonly rows: readonly VariableRow[];
}

type Project = Awaited<ReturnType<CloudApi["readProject"]>>;
type ProjectEnvironment = Project["environments"][number];

type Resources = Awaited<
  ReturnType<CloudApi["environmentResources"]>
>["resources"];

/**
 * An environment as the page reads it: its variables, its services' roles,
 * where they answer, the databases it runs, and the branch it tracks.
 */
interface Listed extends EnvironmentVariables {
  readonly branch: string | null;
  readonly roles: ServiceRoles;
  readonly addresses: ReadonlyMap<string, string>;
  readonly resources: Resources;
}

/** Reads an environment for the page. */
async function listEnvironment(
  api: CloudApi,
  projectId: string,
  { id, name, services }: ProjectEnvironment,
  branch: string | null,
): Promise<Listed> {
  const [{ variables }, { resources }] = await Promise.all([
    api.listVariables(projectId, id),
    api.environmentResources(projectId, id),
  ]);
  const roles = await rolesAmong(
    api,
    services,
    new Set(resources.map(({ serviceId }) => serviceId)),
  );
  return {
    environment: {
      id,
      name,
      services: services.map((service) => ({
        id: service.id,
        name: service.name,
      })),
    },
    variables,
    branch,
    roles,
    resources,
    addresses: new Map(
      services.flatMap(({ id: serviceId, primaryHost }) =>
        primaryHost ? [[serviceId, `https://${primaryHost}`]] : [],
      ),
    ),
  };
}

function serviceOf(
  { environment, addresses }: Listed,
  id: string | null | undefined,
): DecidedService | null {
  const service = environment.services.find((one) => one.id === id);
  return service
    ? { ...service, address: addresses.get(service.id) ?? null }
    : null;
}

function factsOf(
  listed: Listed,
  config: ProjectConfig,
  expectsDashboard: boolean,
): DecidedFacts {
  const { apps, dashboard, appVolume } = listed.roles;
  const { resources, variables } = listed;
  const { missing } = plannedConnections(
    { resources, serviceIds: apps, variables },
    config,
  );
  return {
    app: apps.length === 1 ? serviceOf(listed, apps[0]) : null,
    dashboard: serviceOf(listed, dashboard),
    expectsDashboard,
    appVolume,
    unneeded: listed.unneeded ?? new Set(),
    held: new Set(variables.map(({ serviceId, key }) => `${serviceId} ${key}`)),
    followable: new Set(
      missing.map(({ serviceId, variable }) => `${serviceId} ${variable}`),
    ),
  };
}

/**
 * Reads the variables of the tenant's project, what each service of its
 * environments is, and what AntelopeJS Cloud can decide for each
 * environment from the running project's config.
 */
export async function readVariables(
  stored: CurrentConnection | undefined,
): Promise<VariablesRead> {
  if (stored?.state !== "connected") return { kind: "disconnected" };
  const { projectId } = stored;
  if (projectId === null) return { kind: "no_project" };
  const [listed, build, config] = await Promise.all([
    readCloud(stored, async (api) => {
      const [{ environments }, details] = await Promise.all([
        api.readProject(projectId),
        api.environments.list(projectId),
      ]);
      return Promise.all(
        environments.map((environment) =>
          listEnvironment(
            api,
            projectId,
            environment,
            details.find(({ id }) => id === environment.id)?.branch ?? null,
          ),
        ),
      );
    }),
    readDashboardBuild(),
    readProjectConfig(),
  ]);
  if (listed.kind !== "ok") return listed;
  const each = listed.value.map((one) => ({
    ...one,
    unneeded: unneededVariables(config, one.branch),
  }));
  return {
    kind: "ok",
    environments: each.map(({ environment }) => environment),
    rows: deriveRows(each, feedsOf(config.envOverrides)),
    decided: each.map((one) => ({
      environmentId: one.environment.id,
      environmentName: one.environment.name,
      plan: planDecided(factsOf(one, config, build !== null), config),
    })),
  };
}

async function readPart<T extends object>(
  stored: CurrentConnection | undefined,
  read: (api: CloudApi, projectId: string) => Promise<T>,
): Promise<PartRead<T>> {
  if (stored?.state !== "connected") return { kind: "disconnected" };
  const { projectId } = stored;
  if (projectId === null) return { kind: "no_project" };
  const part = await readCloud(stored, (api) => read(api, projectId));
  return part.kind === "ok" ? { kind: "ok", ...part.value } : part;
}

/**
 * Reads the environments of the tenant's project and the services a variable
 * can be added on. It lists the variables of one environment, the one named
 * `shown` or else the first, so that a token that may not reach the
 * variables reads as `forbidden` before a person types a value.
 */
export async function readTargets(
  stored: CurrentConnection | undefined,
  shown: string | undefined,
): Promise<PartRead<ReadEnvironments>> {
  return readPart(stored, async (api, projectId) => {
    const { environments } = await api.readProject(projectId);
    const [first] = environments;
    const checked = environments.find(({ name }) => name === shown) ?? first;
    if (checked) await api.listVariables(projectId, checked.id);
    return { environments };
  });
}

/**
 * Reads the variables of the one environment of the tenant's project that
 * runs `serviceId`, no row when none does. The rows name no config path they
 * feed, and no missing variable is among them.
 */
export async function readHeldRows(
  stored: CurrentConnection | undefined,
  serviceId: string,
): Promise<PartRead<ReadRows>> {
  return readPart(stored, async (api, projectId) => {
    const { environments } = await api.readProject(projectId);
    const environment = environments.find(({ services }) =>
      services.some(({ id }) => id === serviceId),
    );
    if (!environment) return { environments, rows: [] };
    const { variables } = await api.listVariables(projectId, environment.id);
    return {
      environments,
      rows: deriveRows([{ environment, variables }], new Map()),
    };
  });
}
