import type {
  CloudApi,
  EnvironmentResource,
  ResourcePlan,
} from "@antelopejs/cloud-sdk";
import { readCloud } from "../connection/cloud";
import type { CurrentConnection } from "../connection/current";
import { rolesAmong } from "../environments/roles";
import { readProjectConfig } from "../variables/project-config";
import {
  type ConnectionFacts,
  type Connections,
  plannedConnections,
} from "./connect";
import { type ProjectModules, readProjectModules } from "./modules";

/** An environment of the project, as the resource routes name it. */
export interface EnvironmentRef {
  id: string;
  name: string;
}

/**
 * What one environment's Resources view reads, in one pass: why there is
 * nothing to show, or the project's environments, the one chosen, what it
 * runs and the plan Cloud computes for the project's modules.
 */
export type ResourcesRead =
  | { kind: "not_connected" }
  | { kind: "no_project" }
  | { kind: "revoked"; managed: boolean }
  | { kind: "forbidden" }
  | { kind: "unreachable" }
  | { kind: "missing" }
  | {
      kind: "unknown_environment";
      requested: string;
      environments: EnvironmentRef[];
    }
  | {
      kind: "ok";
      environments: EnvironmentRef[];
      environment: EnvironmentRef;
      modules: ProjectModules;
      resources: EnvironmentResource[];
      plan: ResourcePlan;
      /** What stands between the environment's databases and its apps. */
      connections: Connections;
    };

type EnvironmentView =
  | (Omit<Extract<ResourcesRead, { kind: "ok" }>, "modules" | "connections"> & {
      facts: ConnectionFacts;
    })
  | Extract<ResourcesRead, { kind: "unknown_environment" | "missing" }>;

/**
 * The environment a request names by name or id, the first of the project's
 * when it names none, `undefined` when the project has no such environment.
 */
export function pickEnvironment<Environment extends EnvironmentRef>(
  environments: readonly Environment[],
  requested: string | undefined,
): Environment | undefined {
  if (requested === undefined) return environments[0];
  return environments.find(
    ({ id, name }) => id === requested || name === requested,
  );
}

async function readEnvironment(
  api: CloudApi,
  projectId: string,
  requested: string | undefined,
  packages: readonly string[],
): Promise<EnvironmentView> {
  const project = await api.readProject(projectId);
  const environments = project.environments.map(({ id, name }) => ({
    id,
    name,
  }));
  const environment = pickEnvironment(environments, requested);
  if (!environment) {
    return requested === undefined || environments.length === 0
      ? { kind: "missing" }
      : { kind: "unknown_environment", requested, environments };
  }
  const [{ resources }, plan, { variables }] = await Promise.all([
    api.environmentResources(projectId, environment.id),
    api.planResources(projectId, environment.id, packages),
    api.listVariables(projectId, environment.id),
  ]);
  const services =
    project.environments.find(({ id }) => id === environment.id)?.services ??
    [];
  const { apps } = await rolesAmong(
    api,
    services,
    new Set(resources.map(({ serviceId }) => serviceId)),
  );
  const facts = { resources, serviceIds: apps, variables };
  return { kind: "ok", environments, environment, resources, plan, facts };
}

/**
 * Reads what AntelopeJS Cloud runs for an environment of the tenant's project,
 * and its plan for the modules of the running project. `requested` is an
 * environment's name or id, the first one the project lists when it is
 * `undefined`.
 *
 * @throws When the running project has no configuration file to read.
 */
export async function readResources(
  stored: CurrentConnection | undefined,
  requested: string | undefined,
): Promise<ResourcesRead> {
  if (stored?.state !== "connected") return { kind: "not_connected" };
  const { projectId } = stored;
  if (projectId === null) return { kind: "no_project" };
  const modules = await readProjectModules();
  const config = readProjectConfig();
  const view = await readCloud(stored, (api) =>
    readEnvironment(api, projectId, requested, modules.packages),
  );
  if (view.kind === "revoked") return view;
  if (view.kind !== "ok") return { kind: view.kind };
  if (view.value.kind !== "ok") return view.value;
  const { facts, ...environment } = view.value;
  return {
    ...environment,
    modules,
    connections: plannedConnections(facts, await config),
  };
}

/** An environment, and the plan of what the next version adds to it. */
export type NextPlan = Pick<
  Extract<ResourcesRead, { kind: "ok" }>,
  "environment" | "plan"
>;

/**
 * Reads the plan alone of the environment {@link readResources} would choose,
 * `undefined` when there is none to read.
 *
 * @throws When the running project has no configuration file to read.
 */
export async function readNextPlan(
  stored: CurrentConnection | undefined,
  requested: string | undefined,
): Promise<NextPlan | undefined> {
  if (stored?.state !== "connected") return undefined;
  const { projectId } = stored;
  if (projectId === null) return undefined;
  const { packages } = await readProjectModules();
  const read = await readCloud(stored, async (api) => {
    const { environments } = await api.readProject(projectId);
    const environment = pickEnvironment(environments, requested);
    if (!environment) return undefined;
    const plan = await api.planResources(projectId, environment.id, packages);
    return { environment, plan };
  });
  return read.kind === "ok" ? read.value : undefined;
}
