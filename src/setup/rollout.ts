import type { EnvironmentDetail } from "@antelopejs/cloud-sdk";
import { PROJECT_REFUSALS } from "../connection/actions";
import { answerOf, answerText, callCloud } from "../connection/cloud";
import { logDecision } from "../log";
import type { ActiveConnection } from "../connection/current";
import {
  callOrRefuse,
  type CloudRefusals,
  refuseCloud,
} from "../connection/refusals";
import {
  COPY_REFUSALS,
  createEnvironment,
  finishCopy,
} from "../environments/copy";
import { defaultBranch } from "../environments/pipeline";
import { convergeEnvironment } from "./converge";
import type { RolloutItem } from "./items";
import {
  blocking,
  type Expected,
  MISSING_ENVIRONMENT,
  readEnvironmentLacks,
  readExpected,
} from "./lacks";
import { type ExtraStage, type ProjectDraft, setups } from "./store";

export type { RolloutItem, StorageItem } from "./items";

const ENVIRONMENT_LIMIT = "cloud.errors.limits.environments_per_project";
const ENVIRONMENT_NAME_TAKEN = "cloud.errors.project.environment_name_taken";
const PRODUCTION = "production";
const STAGE_REFUSALS: CloudRefusals = {
  ...PROJECT_REFUSALS,
  codes: COPY_REFUSALS,
};

type StageOutcome = Extract<RolloutItem, { step: "environment" }>["outcome"];

/**
 * Creates the stage `name`, or takes the one `existing` lists. A copy is
 * recorded before it is asked for, until its secrets are its own: one an
 * earlier apply left with the secrets of Production, because its answer was
 * lost or the server stopped, gets its own here.
 */
async function applyStage(
  connection: ActiveConnection,
  projectId: string,
  name: ExtraStage,
  existing: readonly EnvironmentDetail[],
  cloneFrom: string | null,
): Promise<StageOutcome> {
  const tenantId = connection._id;
  const copy = { projectId, stage: name };
  const wasUnfinished = await setups().isCopyUnfinished(tenantId, copy);
  const found = existing.find((environment) => environment.name === name);
  if (found) {
    if (wasUnfinished) {
      await callOrRefuse(
        connection,
        (api) => finishCopy(api, projectId, found.id),
        STAGE_REFUSALS,
      );
      await setups().markCopyUnfinished(tenantId, copy, false);
    }
    return "existing";
  }
  if (cloneFrom !== null) {
    await setups().markCopyUnfinished(tenantId, copy, true);
  }
  const created = await callCloud(connection, (api) =>
    createEnvironment(api, projectId, {
      name,
      branch: defaultBranch(name),
      cloneFrom,
    }),
  );
  const createdNothing =
    created.kind === "refused" && !COPY_REFUSALS.has(created.code);
  if (created.kind === "ok" || (createdNothing && !wasUnfinished)) {
    await setups().markCopyUnfinished(tenantId, copy, false);
  }
  if (created.kind === "ok") return "created";
  if (created.kind === "refused" && created.code === ENVIRONMENT_LIMIT) {
    return "not_on_plan";
  }
  if (created.kind === "refused" && created.code === ENVIRONMENT_NAME_TAKEN) {
    return "existing";
  }
  throw await refuseCloud(connection._id, created, STAGE_REFUSALS);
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
 * Creates each of `stages` that `existing` does not list, as a copy of the
 * environment `cloneFrom` names, or empty for `null`.
 */
async function applyEnvironments(
  connection: ActiveConnection,
  projectId: string,
  stages: readonly ExtraStage[],
  existing: readonly EnvironmentDetail[],
  cloneFrom: string | null,
): Promise<EnvironmentsApplied> {
  const applied: EnvironmentsApplied = {
    items: existing.some(({ name }) => name === PRODUCTION)
      ? [{ step: "environment", name: PRODUCTION, outcome: "existing" }]
      : [],
    notOnPlan: [],
  };
  for (const name of stages) {
    const outcome = await applyStage(
      connection,
      projectId,
      name,
      existing,
      cloneFrom,
    );
    applied.items.push({ step: "environment", name, outcome });
    if (outcome === "not_on_plan") applied.notOnPlan.push(name);
  }
  return applied;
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
 * confirmed, with what it answered, and never as lacking nothing. One the
 * project does not have lacks itself.
 */
async function remainingOf(
  connection: ActiveConnection,
  projectId: string,
  expected: Expected,
  names: readonly string[],
): Promise<RolloutItem[]> {
  const items: RolloutItem[] = [];
  const listed = await listEnvironments(connection, projectId);
  for (const name of names) {
    const found = listed.find((environment) => environment.name === name);
    const read = await callCloud(connection, async (api) =>
      found
        ? readEnvironmentLacks(api, projectId, found.id, expected)
        : MISSING_ENVIRONMENT.lacks,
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

/**
 * Why the plan gave the app no address, created no dashboard, or has no
 * variable to point the app's files at its volume, once for the project.
 */
function leftAsItIs({ address, dashboard, storage }: Expected): RolloutItem[] {
  const items: RolloutItem[] = [];
  if (address.kind !== "public") {
    items.push({ step: "address", outcome: address.kind });
  }
  if (dashboard?.kind === "port_out_of_range") {
    const { kind: outcome, port } = dashboard;
    items.push({ step: "dashboard", outcome, port });
  }
  if (storage.kind === "local_disk" && storage.key === null) {
    items.push({ step: "storage", outcome: "no_variable" });
  }
  return items;
}

/**
 * The environments of the plan. A plan that fills the environments, `fill`
 * naming what it puts there, creates each chosen stage empty and gives
 * Production then each stage the app, its volume and its address, the
 * dashboard, the databases the modules need, the app's connection to them
 * and the variables AntelopeJS Cloud decides, and reports what each still
 * lacks. A copy of Production would carry its addresses and secrets, which
 * the fill keeps as held, and databases AntelopeJS Cloud never delivers:
 * only a database the plan creates is deployed. With no port to open the
 * app on, or a dashboard AntelopeJS Cloud cannot run, the rest is done and
 * the reason is reported once. A plan that keeps the services of a project,
 * `fill` being `null`, creates each stage with the services of Production
 * and secrets of its own, and nothing else.
 */
export async function applyRollout(
  connection: ActiveConnection,
  projectId: string,
  stages: readonly ExtraStage[],
  fill: Expected | null,
): Promise<EnvironmentsApplied> {
  const listed = await listEnvironments(connection, projectId);
  const filled =
    fill === null
      ? []
      : await convergeEnvironments(connection, projectId, fill, listed, [
          PRODUCTION,
        ]);
  const production = listed.find(({ name }) => name === PRODUCTION);
  const applied = await applyEnvironments(
    connection,
    projectId,
    stages,
    listed,
    fill === null ? (production?.id ?? null) : null,
  );
  if (fill === null) return applied;
  const reached = stagesOf(applied);
  const staged =
    reached.length === 0
      ? []
      : await convergeEnvironments(
          connection,
          projectId,
          fill,
          await listEnvironments(connection, projectId),
          reached,
        );
  const remaining = await remainingOf(connection, projectId, fill, [
    PRODUCTION,
    ...reached,
  ]);
  return {
    items: [
      ...filled,
      ...applied.items,
      ...staged,
      ...remaining,
      ...leftAsItIs(fill),
    ],
    notOnPlan: applied.notOnPlan,
  };
}

/**
 * Whether the plan fills each environment with its services, databases and
 * variables (`fill`), as for a project it creates or the project AntelopeJS
 * Cloud made for a development environment, or leaves the services of a
 * project it links as they are (`keep`).
 */
export type ServicesPlan = "fill" | "keep";

/**
 * What the plan does with the services of the project: it fills those of a
 * project it creates and of the managed project, and keeps those of a
 * project it links.
 */
export function servicesPlanOf(
  draft: ProjectDraft | undefined,
  managed: boolean,
): ServicesPlan {
  return managed || draft?.kind === "new" ? "fill" : "keep";
}

/**
 * What the plan puts in each environment it fills, as the project's work
 * tree and config say: `null` when it keeps the services.
 */
export async function rolloutPlan(
  services: ServicesPlan,
  repository: string,
): Promise<Expected | null> {
  return services === "keep" ? null : readExpected(repository);
}
