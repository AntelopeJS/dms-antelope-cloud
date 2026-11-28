import type { EnvironmentDetail } from "@antelopejs/cloud-sdk";
import { PROJECT_REFUSALS } from "../connection/actions";
import { callCloud } from "../connection/cloud";
import type { ActiveConnection } from "../connection/current";
import { callOrRefuse, refuseCloud } from "../connection/refusals";
import {
  type DashboardBuild,
  readDashboardBuild,
} from "../dashboard/dockerfile";
import {
  DASHBOARD_REFUSALS,
  type DashboardOutcome,
  type DashboardSource,
  ensureDashboard,
} from "../dashboard/service";
import {
  ADDRESS_REFUSALS,
  type AppAddress,
  appAddressOf,
  type OpenOutcome,
  openEnvironment,
} from "../environments/address";
import { defaultBranch } from "../environments/pipeline";
import { readProjectConfig } from "../variables/project-config";
import { type AppStorage, appStorageOf } from "./storage";
import { giveAppVolume, VOLUME_REFUSALS, type VolumeOutcome } from "./volume";
import type { ExtraStage, ProjectDraft } from "./store";

const ENVIRONMENT_LIMIT = "cloud.errors.limits.environments_per_project";
const ENVIRONMENT_NAME_TAKEN = "cloud.errors.project.environment_name_taken";
const PRODUCTION = "production";

/**
 * What applying the plan did to an environment, to the address of its app or
 * to its dashboard.
 */
export type RolloutItem =
  | {
      step: "environment";
      name: string;
      outcome: "created" | "existing" | "not_on_plan";
    }
  | AddressItem
  | DashboardItem
  | StorageItem;

/**
 * What applying the plan did about the volume the app keeps its files on:
 * for each environment, that its app got one or had one at `mountPath`, or
 * why it has none, `key` being the variable to point at one; or, once for
 * the project, that no `envOverrides` variable feeds the folder the files go
 * to, so the volume has nothing to point at it.
 */
export type StorageItem =
  | {
      step: "storage";
      name: string;
      outcome: "attached" | "existing";
      mountPath: string;
    }
  | {
      step: "storage";
      name: string;
      outcome: "not_on_plan" | "not_one_app";
      key: string | null;
    }
  | { step: "storage"; outcome: "no_variable" };

/**
 * What applying the plan did about the dashboard of the project: for each
 * environment, that its dashboard was created, opened or left as it is, on
 * `port`; or, once for the project, that none was created, its Dockerfile
 * exposing a port AntelopeJS Cloud runs no service on.
 */
type DashboardItem =
  | {
      step: "dashboard";
      name: string;
      outcome: DashboardOutcome;
      port: number;
    }
  | { step: "dashboard"; outcome: "port_out_of_range"; port: number };

/**
 * What applying the plan did about the address of the app: for each
 * environment, that its app was opened to the internet on `port`, or why it
 * was left as it is; or, once for the project, why no environment was
 * opened, the config naming no usable port.
 */
type AddressItem =
  | { step: "address"; name: string; outcome: "opened"; port: number }
  | {
      step: "address";
      name: string;
      outcome: Exclude<OpenOutcome, "opened">;
    }
  | { step: "address"; outcome: Exclude<AppAddress["kind"], "public"> };

type StageOutcome = Extract<RolloutItem, { step: "environment" }>["outcome"];

async function applyStage(
  connection: ActiveConnection,
  projectId: string,
  name: ExtraStage,
  existing: readonly EnvironmentDetail[],
): Promise<StageOutcome> {
  if (existing.some((environment) => environment.name === name)) {
    return "existing";
  }
  const production = existing.find(
    (environment) => environment.name === PRODUCTION,
  );
  const created = await callCloud(connection, (api) =>
    api.environments.create(projectId, {
      name,
      branch: defaultBranch(name),
      cloneFrom: production?.id ?? null,
    }),
  );
  if (created.kind === "ok") return "created";
  if (created.kind === "refused" && created.code === ENVIRONMENT_LIMIT) {
    return "not_on_plan";
  }
  if (created.kind === "refused" && created.code === ENVIRONMENT_NAME_TAKEN) {
    return "existing";
  }
  throw await refuseCloud(connection._id, created, PROJECT_REFUSALS);
}

/** What the rollout did, in order, and the chosen stages the plan has no room for. */
export interface EnvironmentsApplied {
  readonly items: RolloutItem[];
  readonly notOnPlan: ExtraStage[];
}

function listEnvironments(
  connection: ActiveConnection,
  projectId: string,
): Promise<EnvironmentDetail[]> {
  return callOrRefuse(
    connection,
    (api) => api.environments.list(projectId),
    PROJECT_REFUSALS,
  );
}

/**
 * Opens each of `names` that `environments` lists without an address: its
 * app gets the port, then its address. One that has an address is reported
 * as it is.
 */
async function openEnvironments(
  connection: ActiveConnection,
  projectId: string,
  port: number,
  environments: readonly EnvironmentDetail[],
  names: readonly string[],
): Promise<AddressItem[]> {
  const items: AddressItem[] = [];
  for (const environment of environments) {
    if (!names.includes(environment.name)) continue;
    const outcome = await callOrRefuse(
      connection,
      (api) => openEnvironment(api, projectId, environment, port),
      ADDRESS_REFUSALS,
    );
    const { name } = environment;
    items.push(
      outcome === "opened"
        ? { step: "address", name, outcome, port }
        : { step: "address", name, outcome },
    );
  }
  return items;
}

async function applyEnvironments(
  connection: ActiveConnection,
  projectId: string,
  stages: readonly ExtraStage[],
  existing: readonly EnvironmentDetail[],
): Promise<EnvironmentsApplied> {
  const applied: EnvironmentsApplied = {
    items: existing.some(({ name }) => name === PRODUCTION)
      ? [{ step: "environment", name: PRODUCTION, outcome: "existing" }]
      : [],
    notOnPlan: [],
  };
  for (const name of stages) {
    const outcome = await applyStage(connection, projectId, name, existing);
    applied.items.push({ step: "environment", name, outcome });
    if (outcome === "not_on_plan") applied.notOnPlan.push(name);
  }
  return applied;
}

/**
 * Gives each of `names` that `environments` lists its dashboard: created
 * where the environment runs none, opened where it has no address, left as
 * it is otherwise.
 */
async function applyDashboards(
  connection: ActiveConnection,
  source: DashboardSource,
  environments: readonly EnvironmentDetail[],
  names: readonly string[],
): Promise<DashboardItem[]> {
  const items: DashboardItem[] = [];
  for (const environment of environments) {
    if (!names.includes(environment.name)) continue;
    const outcome = await callOrRefuse(
      connection,
      (api) => ensureDashboard(api, source, environment),
      DASHBOARD_REFUSALS,
    );
    const { name } = environment;
    items.push({ step: "dashboard", name, outcome, port: source.port });
  }
  return items;
}

function storageItem(
  name: string,
  outcome: VolumeOutcome,
  key: string | null,
): StorageItem {
  return outcome.kind === "attached" || outcome.kind === "existing"
    ? {
        step: "storage",
        name,
        outcome: outcome.kind,
        mountPath: outcome.mountPath,
      }
    : { step: "storage", name, outcome: outcome.kind, key };
}

/**
 * Gives the app of each of `names` that `environments` lists the volume its
 * files go to, unless it has one.
 *
 * @param key The variable that points the files at a folder of it
 */
async function applyVolumes(
  connection: ActiveConnection,
  projectId: string,
  key: string | null,
  environments: readonly EnvironmentDetail[],
  names: readonly string[],
): Promise<StorageItem[]> {
  const items: StorageItem[] = [];
  for (const environment of environments) {
    if (!names.includes(environment.name)) continue;
    const outcome = await callOrRefuse(
      connection,
      (api) => giveAppVolume(api, projectId, environment),
      VOLUME_REFUSALS,
    );
    items.push(storageItem(environment.name, outcome, key));
  }
  return items;
}

/** What a rollout gives the services of each environment it reaches. */
interface Reach {
  /** The port the app is opened on, `null` to leave the apps as they are. */
  readonly port: number | null;
  /** What the dashboard is created from, `null` to create none. */
  readonly dashboard: DashboardSource | null;
  /**
   * The app gets a volume for its files, `key` being the variable that points
   * them at it; `null` to give none.
   */
  readonly volume: { readonly key: string | null } | null;
}

/** The address of the app, its volume, then the dashboard, of each of `names`. */
async function reachEnvironments(
  connection: ActiveConnection,
  projectId: string,
  { port, dashboard, volume }: Reach,
  environments: readonly EnvironmentDetail[],
  names: readonly string[],
): Promise<RolloutItem[]> {
  const opened =
    port === null
      ? []
      : await openEnvironments(
          connection,
          projectId,
          port,
          environments,
          names,
        );
  const volumes =
    volume === null
      ? []
      : await applyVolumes(
          connection,
          projectId,
          volume.key,
          environments,
          names,
        );
  const dashboards =
    dashboard === null
      ? []
      : await applyDashboards(connection, dashboard, environments, names);
  return [...opened, ...volumes, ...dashboards];
}

/**
 * What the stages of the plan that exist once it ran still lack: AntelopeJS
 * Cloud copies the services of Production into a stage it creates, their
 * address and the dashboard included, so this reads the environments again
 * only for a plan that has stages, and writes only what a stage lacks.
 */
async function reachStages(
  connection: ActiveConnection,
  projectId: string,
  reach: Reach,
  { items }: EnvironmentsApplied,
): Promise<RolloutItem[]> {
  const stages = items.flatMap((item) =>
    item.step === "environment" &&
    item.name !== PRODUCTION &&
    item.outcome !== "not_on_plan"
      ? [item.name]
      : [],
  );
  const reachesNothing =
    reach.port === null && reach.dashboard === null && reach.volume === null;
  if (stages.length === 0 || reachesNothing) return [];
  return reachEnvironments(
    connection,
    projectId,
    reach,
    await listEnvironments(connection, projectId),
    stages,
  );
}

/** What a plan gives the project it creates beside its environments. */
export interface RolloutPlan {
  /** The address its config lets its app have, `null` for a project the plan links. */
  readonly address: AppAddress | null;
  /** How its dashboard is built and from which repository, `null` without one or for a project the plan links. */
  readonly dashboard: {
    readonly build: DashboardBuild;
    readonly repository: string;
  } | null;
  /** What its app keeps its files on, `null` for a project the plan links. */
  readonly storage: AppStorage | null;
}

function reachOf(projectId: string, plan: RolloutPlan): Reach {
  const { address, dashboard, storage } = plan;
  return {
    port: address?.kind === "public" ? address.port : null,
    volume: storage?.kind === "local_disk" ? { key: storage.key } : null,
    dashboard:
      dashboard?.build.kind === "public"
        ? {
            projectId,
            repository: dashboard.repository,
            port: dashboard.build.port,
          }
        : null,
  };
}

/**
 * Why the plan gave the app no address, created no dashboard, or has no
 * variable to point the app's files at its volume, once for the project.
 */
function leftAsItIs({
  address,
  dashboard,
  storage,
}: RolloutPlan): RolloutItem[] {
  const items: RolloutItem[] = [];
  if (address !== null && address.kind !== "public") {
    items.push({ step: "address", outcome: address.kind });
  }
  if (dashboard?.build.kind === "port_out_of_range") {
    const { kind: outcome, port } = dashboard.build;
    items.push({ step: "dashboard", outcome, port });
  }
  if (storage?.kind === "local_disk" && storage.key === null) {
    items.push({ step: "storage", outcome: "no_variable" });
  }
  return items;
}

/**
 * The environments of the plan, their addresses, the app's volume and their
 * dashboard: Production's app is opened on the plan's port first, then gets
 * the volume its files go to when the project keeps them on its disk, then
 * Production gets the dashboard, then each chosen stage is created with the
 * services of Production, their volume declared empty, and a stage still
 * without an address, a volume or a dashboard gets one.
 * With no port to open the apps on, or a dashboard AntelopeJS Cloud cannot
 * run, the rest is done and the reason is reported once; a plan that links a
 * project opens and creates nothing.
 */
export async function applyRollout(
  connection: ActiveConnection,
  projectId: string,
  stages: readonly ExtraStage[],
  plan: RolloutPlan,
): Promise<EnvironmentsApplied> {
  const listed = await listEnvironments(connection, projectId);
  const reach = reachOf(projectId, plan);
  const production = await reachEnvironments(
    connection,
    projectId,
    reach,
    listed,
    [PRODUCTION],
  );
  const applied = await applyEnvironments(
    connection,
    projectId,
    stages,
    listed,
  );
  const staged = await reachStages(connection, projectId, reach, applied);
  return {
    items: [...production, ...applied.items, ...staged, ...leftAsItIs(plan)],
    notOnPlan: applied.notOnPlan,
  };
}

/**
 * Whether the plan gives Production's services their address and dashboard
 * (`give`), as for a project it creates or the project AntelopeJS Cloud made
 * for a development environment, or leaves the services of a project it
 * links as they are (`keep`).
 */
export type ServicesPlan = "give" | "keep";

/**
 * What the plan does with Production's services: it gives them to a project
 * it creates and to the managed project, and keeps those of a project it links.
 */
export function servicesPlanOf(
  draft: ProjectDraft | undefined,
  managed: boolean,
): ServicesPlan {
  return draft?.kind === "new" || managed ? "give" : "keep";
}

/**
 * What the plan gives the project beside its environments: when it gives
 * the services, the address its config allows and the dashboard its work
 * tree builds; nothing when it keeps them.
 */
export async function rolloutPlan(
  services: ServicesPlan,
  repository: string,
): Promise<RolloutPlan> {
  if (services === "keep") {
    return { address: null, dashboard: null, storage: null };
  }
  const [config, build] = await Promise.all([
    readProjectConfig(),
    readDashboardBuild(),
  ]);
  return {
    address: appAddressOf(config),
    dashboard: build === null ? null : { build, repository },
    storage: appStorageOf(config),
  };
}
