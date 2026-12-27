import type {
  CloudApi,
  EnvironmentDeployment,
  EnvironmentDetail,
} from "@antelopejs/cloud-sdk";
import { HTTPResult } from "@antelopejs/interface-api";
import { z } from "zod";
import { cloudSettings } from "../config";
import { PROJECT_REFUSALS } from "../connection/actions";
import { announceProject } from "../connection/announce";
import { type CloudRead, readCloud } from "../connection/cloud";
import {
  readConnection,
  type ActiveConnection,
  type CurrentConnection,
} from "../connection/current";
import {
  badRequest,
  callOrRefuse,
  type CloudRefusals,
  conflict,
  NOT_CONNECTED,
  refuse,
  unprocessable,
} from "../connection/refusals";
import { moveEnvironmentBranch } from "../git/promotion";
import { type CommitId, commitId, environmentBranch } from "../git/refs";
import { inPromotionTurn } from "../git/write-lock";
import { LINKED_SERVICES_NOT_DEPLOYED } from "../setup/deploy";
import { incompleteRefusal } from "../setup/guard";
import { slugify } from "../slug";
import {
  COPY_REFUSALS,
  createEnvironment as createCloudEnvironment,
} from "./copy";
import { followPromotion, isFollowing } from "./follower";
import {
  defaultBranch,
  isOutdated,
  promotionRoute,
  promotionTarget,
} from "./pipeline";

interface LinkedProject {
  readonly connection: ActiveConnection;
  readonly projectId: string;
}

const NO_PROJECT = conflict("no_project");
const ENVIRONMENT_REQUIRED = badRequest("environment_required");
const UNKNOWN_ENVIRONMENT = unprocessable("unknown_environment");
const NO_NEXT_STAGE = conflict("no_next_stage");
const NOTHING_TO_PROMOTE = conflict("nothing_to_promote");
const PROMOTION_OUTDATED = conflict("promotion_outdated");
const ENVIRONMENT_NAME_REQUIRED = badRequest("environment_name_required");
const ALREADY_SERVING = conflict("already_serving");
const UNDER_WAY = new Set<EnvironmentDeployment["status"]>([
  "queued",
  "building",
  "checking",
  "switching",
]);

const ENVIRONMENT_REFUSALS: CloudRefusals = {
  missing: UNKNOWN_ENVIRONMENT,
  codes: new Map([
    ...COPY_REFUSALS,
    [
      "cloud.errors.limits.environments_per_project",
      conflict("environment_limit"),
    ],
    [
      "cloud.errors.project.environment_protected",
      conflict("environment_protected"),
    ],
    [
      "cloud.errors.project.environment_name_taken",
      conflict("environment_name_taken"),
    ],
    [
      "cloud.errors.project.invalid_environment_name",
      badRequest("invalid_environment_name"),
    ],
    ["cloud.errors.project.invalid_branch", badRequest("invalid_branch")],
    ["cloud.errors.promotion.no_repository", conflict("no_repository")],
    [
      "cloud.errors.promotion.no_target_services",
      conflict("no_target_services"),
    ],
    ["cloud.errors.promotion.commit_not_found", conflict("commit_not_found")],
    ["cloud.errors.promotion.invalid", badRequest("invalid_promotion")],
    [LINKED_SERVICES_NOT_DEPLOYED, conflict("linked_services_not_delivered")],
  ]),
};

async function linkedProject(tenantId: string): Promise<LinkedProject> {
  const stored = await readConnection(tenantId);
  if (stored?.state !== "connected") throw refuse(NOT_CONNECTED);
  if (stored.projectId === null) throw refuse(NO_PROJECT);
  return { connection: stored, projectId: stored.projectId };
}

/**
 * The environments of the project a stored connection publishes, as
 * AntelopeJS Cloud lists them: `undefined` without a signed-in workspace and
 * its project.
 */
export async function readEnvironments(
  stored: CurrentConnection | undefined,
): Promise<CloudRead<EnvironmentDetail[]> | undefined> {
  if (stored?.state !== "connected" || stored.projectId === null) {
    return undefined;
  }
  const { projectId } = stored;
  return readCloud(stored, (api) => api.environments.list(projectId));
}

function callProject<T>(
  { connection, projectId }: LinkedProject,
  call: (api: CloudApi, projectId: string) => Promise<T>,
  refusals: CloudRefusals,
): Promise<T> {
  return callOrRefuse(connection, (api) => call(api, projectId), refusals);
}

/**
 * The environments of the project the tenant publishes, as AntelopeJS Cloud
 * lists them.
 *
 * @throws The refusal of a tenant without a project, or of a failed read.
 */
export async function listEnvironments(
  tenantId: string,
): Promise<EnvironmentDetail[]> {
  return callProject(
    await linkedProject(tenantId),
    (api, projectId) => api.environments.list(projectId),
    PROJECT_REFUSALS,
  );
}

/**
 * Reads the environment a row action names in its `environment` query
 * parameter.
 *
 * @throws The refusal of a request that names none.
 */
export function parseEnvironmentId(
  raw: Parameters<z.ZodString["safeParse"]>[0],
): string {
  const parsed = z.string().min(1).safeParse(raw);
  if (!parsed.success) throw refuse(ENVIRONMENT_REQUIRED);
  return parsed.data;
}

/** Reads the commit a row showed, `undefined` for a request that names none. */
export function parseShownCommit(
  raw: Parameters<z.ZodString["safeParse"]>[0],
): string | undefined {
  return z.string().safeParse(raw).data;
}

/**
 * What a promotion started: the push of the branch the next stage tracks,
 * which AntelopeJS Cloud deploys, the deployment AntelopeJS Cloud started for
 * it, or the deployment of the commit already under way, whose id is `null`
 * while AntelopeJS Cloud has not started the one an earlier push asked for.
 */
export type PromotionAnswer =
  | { readonly via: "push"; readonly branch: string; readonly commit: string }
  | {
      readonly via: "cloud";
      readonly deploymentId: string;
      readonly commit: string;
    }
  | {
      readonly via: "under_way";
      readonly deploymentId: string | null;
      readonly commit: string;
    };

async function deployThroughCloud(
  project: LinkedProject,
  environmentId: string,
  commit: string,
): Promise<PromotionAnswer> {
  const receipt = await callProject(
    project,
    (api, projectId) =>
      api.environments.promote(projectId, environmentId, { commit }),
    ENVIRONMENT_REFUSALS,
  );
  return { via: "cloud", ...receipt };
}

async function deployHeldCommit(
  project: LinkedProject,
  environmentId: string,
  commit: string,
): Promise<PromotionAnswer> {
  const { serving, target } = await callProject(
    project,
    (api, projectId) => api.environments.read(projectId, environmentId),
    ENVIRONMENT_REFUSALS,
  );
  if (serving?.commit === commit) throw refuse(ALREADY_SERVING);
  if (target?.commit === commit) {
    return UNDER_WAY.has(target.status)
      ? { via: "under_way", deploymentId: target.id, commit }
      : deployThroughCloud(project, environmentId, commit);
  }
  return isFollowing(project.connection._id, environmentId, commit)
    ? { via: "under_way", deploymentId: null, commit }
    : deployThroughCloud(project, environmentId, commit);
}

function isFollowedAlready(answer: PromotionAnswer): boolean {
  return answer.via === "under_way" && answer.deploymentId === null;
}

async function reachNextStage(
  project: LinkedProject,
  environments: readonly EnvironmentDetail[],
  to: EnvironmentDetail,
  commit: CommitId,
): Promise<PromotionAnswer> {
  const route = promotionRoute(to, environments);
  if (route.kind === "refused") throw refuse(conflict(route.refusal));
  if (route.kind === "cloud") {
    return inPromotionTurn(() => deployHeldCommit(project, to.id, commit));
  }
  const { environment } = route;
  return inPromotionTurn(async () => {
    const move = await moveEnvironmentBranch(
      cloudSettings().repositoryPath,
      environment,
      commit,
    );
    if (move.kind === "refused") throw refuse(conflict(move.refusal));
    if (move.kind === "held") return deployHeldCommit(project, to.id, commit);
    return { via: "push", branch: environmentBranch(environment), commit };
  });
}

/**
 * Puts, on the next stage of the pipeline, the commit the environment
 * `fromEnvironmentId` serves. A stage that tracks an `env/<name>` branch gets
 * it by a push of that branch, which AntelopeJS Cloud deploys; a stage that
 * tracks no branch, or whose branch on origin holds the commit already, gets
 * it from AntelopeJS Cloud directly, unless a deployment of it is under way or
 * an earlier promotion pushed it and AntelopeJS Cloud has not started it yet.
 * What the next stage serves keeps the traffic until the new version passes
 * its health check. Promotions run one after the other, and none pushes while
 * a publish runs.
 *
 * @param shownCommit The commit the owner was shown and confirmed, empty for
 * none; left out, whatever the environment serves now is promoted
 * @throws The refusal of an environment that is the last stage, outside the
 * pipeline, that serves another commit than `shownCommit` now, or that serves
 * no version a full commit id names; of a next stage
 * that tracks a branch other than its own `env/<name>`, or one another
 * environment tracks too, or that serves the commit already; of a next stage
 * of a project AntelopeJS Cloud manages that lacks a service, a database or a
 * variable it needs to start, before anything is written; and of a branch the
 * repository cannot move on origin.
 */
export async function promote(
  tenantId: string,
  fromEnvironmentId: string,
  shownCommit?: string,
): Promise<PromotionAnswer> {
  const project = await linkedProject(tenantId);
  const environments = await callProject(
    project,
    (api, projectId) => api.environments.list(projectId),
    PROJECT_REFUSALS,
  );
  const from = environments.find(({ id }) => id === fromEnvironmentId);
  if (!from) throw refuse(UNKNOWN_ENVIRONMENT);
  const to = promotionTarget(environments, from.id);
  if (!to) throw refuse(NO_NEXT_STAGE);
  if (isOutdated(from, shownCommit)) {
    await announceProject(tenantId);
    throw refuse(PROMOTION_OUTDATED);
  }
  const commit = commitId(from.serving?.commit);
  if (!commit) throw refuse(NOTHING_TO_PROMOTE);
  const incomplete = await incompleteRefusal(tenantId, to.name);
  if (incomplete) {
    const { status, error } = conflict(incomplete.code);
    throw new HTTPResult(status, {
      error,
      message: incomplete.message,
      refusal: incomplete,
    });
  }
  const answer = await reachNextStage(project, environments, to, commit);
  if (!isFollowedAlready(answer)) followPromotion(tenantId, to, commit);
  await announceProject(tenantId);
  return answer;
}

const newEnvironmentSchema = z.object({
  name: z.string().trim().min(1),
  branch: z.string().trim().nullish(),
  cloneFrom: z.string().nullish(),
});

/** What the New environment dialog sends. */
export type NewEnvironmentInput = z.infer<typeof newEnvironmentSchema>;

/** Reads the body of the New environment dialog. */
export function parseNewEnvironment(
  body: Parameters<typeof newEnvironmentSchema.safeParse>[0],
): NewEnvironmentInput | undefined {
  return newEnvironmentSchema.safeParse(body).data;
}

/**
 * Creates an environment in the project, building `env/<name>` unless the
 * dialog names another branch, and copying the services of `cloneFrom` with
 * secrets of its own. The tenant's open pages read the project again even
 * after a refusal, which may leave the environment in the list.
 */
export async function createEnvironment(
  tenantId: string,
  input: NewEnvironmentInput | undefined,
): Promise<void> {
  if (!input) throw refuse(ENVIRONMENT_NAME_REQUIRED);
  const project = await linkedProject(tenantId);
  try {
    await callProject(
      project,
      (api, projectId) =>
        createCloudEnvironment(api, projectId, {
          name: input.name,
          branch: input.branch || defaultBranch(slugify(input.name)),
          cloneFrom: input.cloneFrom || null,
        }),
      ENVIRONMENT_REFUSALS,
    );
  } finally {
    await announceProject(tenantId);
  }
}

/** Deletes an environment of the project. AntelopeJS Cloud refuses a protected one. */
export async function deleteEnvironment(
  tenantId: string,
  environmentId: string,
): Promise<void> {
  const project = await linkedProject(tenantId);
  await callProject(
    project,
    (api, projectId) => api.environments.delete(projectId, environmentId),
    ENVIRONMENT_REFUSALS,
  );
  await announceProject(tenantId);
}
