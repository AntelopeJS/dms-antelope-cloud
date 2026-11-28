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

type Project = Awaited<ReturnType<CloudApi["readProject"]>>;
type ProjectEnvironment = Project["environments"][number];

type Resources = Awaited<
  ReturnType<CloudApi["environmentResources"]>
>["resources"];

/**
 * An environment as the page reads it: its variables, its services' roles,
 * where they answer, and the databases it runs.
 */
interface Listed extends EnvironmentVariables {
  readonly roles: ServiceRoles;
  readonly addresses: ReadonlyMap<string, string>;
  readonly resources: Resources;
}

async function listEnvironment(
  api: CloudApi,
  projectId: string,
  { id, name, services }: ProjectEnvironment,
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
  const { apps, dashboard } = listed.roles;
  const { resources, variables } = listed;
  const { missing } = plannedConnections(
    { resources, serviceIds: apps, variables },
    config,
  );
  return {
    app: apps.length === 1 ? serviceOf(listed, apps[0]) : null,
    dashboard: serviceOf(listed, dashboard),
    expectsDashboard,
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
  const [listed, config, build] = await Promise.all([
    readCloud(stored, async (api) => {
      const { environments } = await api.readProject(projectId);
      return Promise.all(
        environments.map((environment) =>
          listEnvironment(api, projectId, environment),
        ),
      );
    }),
    readProjectConfig(),
    readDashboardBuild(),
  ]);
  if (listed.kind !== "ok") return listed;
  return {
    kind: "ok",
    environments: listed.value.map(({ environment }) => environment),
    rows: deriveRows(listed.value, feedsOf(config.envOverrides)),
    decided: listed.value.map((one) => ({
      environmentId: one.environment.id,
      environmentName: one.environment.name,
      plan: planDecided(factsOf(one, config, build !== null), config),
    })),
  };
}
