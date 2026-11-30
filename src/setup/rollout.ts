import type { EnvironmentDetail } from "@antelopejs/cloud-sdk";
import { PROJECT_REFUSALS } from "../connection/actions";
import { answerOf, answerText, callCloud } from "../connection/cloud";
import { logDecision } from "../log";
import type { ActiveConnection } from "../connection/current";
import { callOrRefuse, refuseCloud } from "../connection/refusals";
import {
  type DashboardBuild,
  readDashboardBuild,
} from "../dashboard/dockerfile";
import {
  DASHBOARD_REFUSALS,
  type DashboardSource,
  ensureDashboard,
} from "../dashboard/service";
import {
  ADDRESS_REFUSALS,
  type AppAddress,
  appAddressOf,
  openEnvironment,
} from "../environments/address";
import { defaultBranch } from "../environments/pipeline";
import { readProjectConfig } from "../variables/project-config";
import { type AppStorage, appStorageOf } from "./storage";
import { convergeEnvironment } from "./converge";
import {
  type AddressItem,
  type DashboardItem,
  type RolloutItem,
  storageItemOf,
} from "./items";
import {
  blocking,
  type Expected,
  readEnvironmentLacks,
  readExpected,
} from "./lacks";
import { giveAppVolume, VOLUME_REFUSALS } from "./volume";
import type { ExtraStage, ProjectDraft } from "./store";

export type { RolloutItem, StorageItem } from "./items";

const ENVIRONMENT_LIMIT = "cloud.errors.limits.environments_per_project";
const ENVIRONMENT_NAME_TAKEN = "cloud.errors.project.environment_name_taken";
const PRODUCTION = "production";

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

/**
 * Gives the app of each of `names` that `environments` lists the volume its
 * files go to, unless it has one. A volume AntelopeJS Cloud refuses, as past
 * a limit of the workspace's plan, is recorded as the step's failure with its
 * status and error code, and the run goes on; a refusal the page names, such
 * as a preview's read-only settings, stops it.
 *
 * @param key The variable that points the files at a folder of it
 */
async function applyVolumes(
  connection: ActiveConnection,
  projectId: string,
  key: string | null,
  environments: readonly EnvironmentDetail[],
  names: readonly string[],
): Promise<RolloutItem[]> {
  const items: RolloutItem[] = [];
  for (const environment of environments) {
    if (!names.includes(environment.name)) continue;
    const { name } = environment;
    const answer = await callCloud(connection, (api) =>
      giveAppVolume(api, projectId, environment),
    );
    if (answer.kind === "ok") {
      items.push(storageItemOf(name, answer.value, key));
    } else if (
      answer.kind === "refused" &&
      !VOLUME_REFUSALS.codes?.has(answer.code)
    ) {
      const { status, code } = answer;
      items.push({ step: "storage", name, outcome: "failed", status, code });
    } else {
      throw await refuseCloud(connection._id, answer, VOLUME_REFUSALS);
    }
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

/**
 * Fills each of `names` that `environments` lists with what the plan puts in
 * it: see {@link convergeEnvironment}.
 */
async function convergeEnvironments(
  connection: ActiveConnection,
  projectId: string,
  expected: Expected,
  environments: readonly EnvironmentDetail[],
  names: readonly string[],
): Promise<RolloutItem[]> {
  const items: RolloutItem[] = [];
  for (const { id, name } of environments) {
    if (!names.includes(name)) continue;
    items.push(
      ...(await convergeEnvironment(connection, projectId, id, name, expected)),
    );
  }
  return items;
}

/** The names of the stages the apply created or found, which it fills too. */
function stagesOf({ items }: EnvironmentsApplied): string[] {
  return items.flatMap((item) =>
    item.step === "environment" &&
    item.name !== PRODUCTION &&
    item.outcome !== "not_on_plan"
      ? [item.name]
      : [],
  );
}

/**
 * What each of `names` still lacks, that stops it, once the apply ran: an
 * environment AntelopeJS Cloud does not answer for is reported as not
 * confirmed, with what it answered, and never as lacking nothing.
 */
async function remainingOf(
  connection: ActiveConnection,
  projectId: string,
  expected: Expected,
  names: readonly string[],
): Promise<RolloutItem[]> {
  const items: RolloutItem[] = [];
  for (const { id, name } of await listEnvironments(connection, projectId)) {
    if (!names.includes(name)) continue;
    const read = await callCloud(connection, (api) =>
      readEnvironmentLacks(api, projectId, id, expected),
    );
    if (read.kind !== "ok") {
      const answer = answerOf(read);
      logDecision(
        `apply ${name}: could not confirm what it holds, AntelopeJS Cloud answered ${answerText(answer)}`,
      );
      items.push({
        step: "remaining",
        name,
        outcome: "unconfirmed",
        ...answer,
      });
      continue;
    }
    const lacks = blocking(read.value);
    logDecision(`apply ${name}: ${lacks.length} lacks that stop it remain`);
    if (lacks.length > 0) {
      items.push({
        step: "remaining",
        name,
        outcome: "lacks",
        lacks,
      });
    }
  }
  return items;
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
  /**
   * What the plan fills each environment it reaches with, services, databases
   * and variables, `null` for a project the plan creates, whose Production
   * AntelopeJS Cloud fills with its app, or links.
   */
  readonly fill: Expected | null;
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
 * A plan that fills the environments goes further: Production and each stage
 * also get the app, the databases the modules need, the connection to them
 * and the variables AntelopeJS Cloud decides, and the apply reports what each
 * still lacks.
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
  const { fill } = plan;
  const production =
    fill === null
      ? await reachEnvironments(
          connection,
          projectId,
          reachOf(projectId, plan),
          listed,
          [PRODUCTION],
        )
      : await convergeEnvironments(connection, projectId, fill, listed, [
          PRODUCTION,
        ]);
  const applied = await applyEnvironments(
    connection,
    projectId,
    stages,
    listed,
  );
  const reached = stagesOf(applied);
  const staged =
    fill === null
      ? await reachStages(
          connection,
          projectId,
          reachOf(projectId, plan),
          applied,
        )
      : await convergeEnvironments(
          connection,
          projectId,
          fill,
          reached.length === 0
            ? []
            : await listEnvironments(connection, projectId),
          reached,
        );
  const remaining =
    fill === null
      ? []
      : await remainingOf(connection, projectId, fill, [
          PRODUCTION,
          ...reached,
        ]);
  return {
    items: [
      ...production,
      ...applied.items,
      ...staged,
      ...remaining,
      ...leftAsItIs(plan),
    ],
    notOnPlan: applied.notOnPlan,
  };
}

/**
 * Whether the plan gives Production's services their address and dashboard
 * (`give`), as for a project it creates, fills each environment with its
 * services, databases and variables (`fill`), as for the project AntelopeJS
 * Cloud made for a development environment, whose Production holds nothing,
 * or leaves the services of a project it links as they are (`keep`).
 */
export type ServicesPlan = "give" | "fill" | "keep";

/**
 * What the plan does with Production's services: it gives them to a project
 * it creates, fills the managed project's, and keeps those of a project it
 * links.
 */
export function servicesPlanOf(
  draft: ProjectDraft | undefined,
  managed: boolean,
): ServicesPlan {
  if (managed) return "fill";
  return draft?.kind === "new" ? "give" : "keep";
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
    return { address: null, dashboard: null, storage: null, fill: null };
  }
  const [config, build, fill] = await Promise.all([
    readProjectConfig(),
    readDashboardBuild(),
    services === "fill" ? readExpected(repository) : null,
  ]);
  return {
    address: appAddressOf(config),
    dashboard: build === null ? null : { build, repository },
    storage: appStorageOf(config),
    fill,
  };
}
