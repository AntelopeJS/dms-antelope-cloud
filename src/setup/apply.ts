import { setTimeout as sleep } from "node:timers/promises";
import type { CloudApi } from "@antelopejs/cloud-sdk";
import { chooseProject } from "../connection/actions";
import { announce, announceProject } from "../connection/announce";
import {
  type CloudCall,
  type CloudFailure,
  callCloud,
} from "../connection/cloud";
import {
  type ActiveConnection,
  isManaged,
  readConnection,
} from "../connection/current";
import {
  badRequest,
  callOrRefuse,
  cloudRefusal,
  type CloudRefusals,
  conflict,
  NOT_CONNECTED,
  refuse,
  refuseCloud,
  unprocessable,
} from "../connection/refusals";
import { readPublishedRepository } from "../connection/repository";
import { connections } from "../connection/store";
import { logDecision } from "../log";
import { defaultBranch } from "../environments/pipeline";
import { failuresOf } from "./items";
import {
  applyRollout,
  type RolloutItem,
  rolloutPlan,
  servicesPlanOf,
} from "./rollout";
import {
  existingDraft,
  type NewProjectDraft,
  type ProjectDraft,
  setups,
} from "./store";

/** What applying the plan did to one thing it names. */
export type ApplyItem =
  | { step: "project"; projectId: string; outcome: "created" | "existing" }
  | { step: "repository"; repository: string; outcome: "linked" }
  | RolloutItem;

const PROJECT_REQUIRED = conflict("project_required");
const PLAN_CHANGED = conflict("plan_changed");
const NO_GITHUB_REMOTE = conflict("no_github_remote");
const PROJECT_SLUG_TAKEN = conflict("project_slug_taken");
const CREATION_IN_PROGRESS = "cloud.errors.projects.creation_in_progress";
const IN_PROGRESS_WAITS = 5;
const IN_PROGRESS_WAIT_MS = 1000;
const REPOSITORY_NOT_VISIBLE = unprocessable("repository_not_visible");
const REPOSITORY_MISMATCH = conflict("repository_mismatch");
const NOT_GRANTED = "cloud.errors.projects.repository_not_granted";
const PRODUCTION = "production";

/**
 * A project creation as the setup sends it: the SDK's body, always with the
 * repository its first service builds from, as `owner/name`, and the branch
 * Production tracks. The key ties a retry to the same body, so neither may be
 * left out.
 */
type NewProjectBody = Parameters<CloudApi["createProject"]>[0] & {
  repository: string;
  branch: string;
};

const PROJECT_CREATION_REFUSALS: CloudRefusals = {
  missing: unprocessable("unknown_project"),
  codes: new Map([
    ["cloud.errors.projects.slug_taken", PROJECT_SLUG_TAKEN],
    ["cloud.errors.projects.idempotency_key_reused", PROJECT_SLUG_TAKEN],
    [CREATION_IN_PROGRESS, conflict("project_creation_in_progress")],
    ["cloud.errors.limits.projects_per_workspace", conflict("project_limit")],
    ["cloud.errors.projects.invalid_slug", badRequest("invalid_project_slug")],
    ["cloud.errors.projects.unknown_region", badRequest("unknown_region")],
    [NOT_GRANTED, REPOSITORY_NOT_VISIBLE],
  ]),
};

const REPOSITORY_REFUSALS: CloudRefusals = {
  missing: unprocessable("unknown_project"),
  codes: new Map([
    ["cloud.errors.projects.invalid_repository", REPOSITORY_NOT_VISIBLE],
    [NOT_GRANTED, REPOSITORY_NOT_VISIBLE],
  ]),
};

/**
 * The page's refusal of a failed call of the apply. When the refusal is that
 * AntelopeJS Cloud cannot see the repository, the setup records it first and
 * tells the open pages: they then keep saying what to do after the answer
 * left the screen.
 */
async function refusalOf(
  tenantId: string,
  failure: CloudFailure,
  refusals: CloudRefusals,
): Promise<ReturnType<typeof refuse>> {
  if (cloudRefusal(failure, refusals) === REPOSITORY_NOT_VISIBLE) {
    await setups().markRepositoryNotVisible(tenantId, true);
    await announceProject(tenantId);
  }
  return refuseCloud(tenantId, failure, refusals);
}

function isInProgress(answer: CloudCall<unknown>): boolean {
  return answer.kind === "refused" && answer.code === CREATION_IN_PROGRESS;
}

/**
 * Asks AntelopeJS Cloud for the plan's new project under the plan's key. A
 * lost answer is asked again once, and a creation that AntelopeJS Cloud is
 * still running is waited for: both resend the same key, so the answer is the
 * project that key created and never a project someone else holds.
 */
async function sendCreation(
  connection: ActiveConnection,
  body: NewProjectBody,
  idempotencyKey: string,
): Promise<CloudCall<{ projectId: string }>> {
  const send = async (): Promise<CloudCall<{ projectId: string }>> =>
    callCloud(connection, (api) => api.createProject(body, { idempotencyKey }));
  let answer = await send();
  if (answer.kind === "unreachable") answer = await send();
  for (let wait = 0; wait < IN_PROGRESS_WAITS && isInProgress(answer); wait++) {
    await sleep(IN_PROGRESS_WAIT_MS);
    answer = await send();
  }
  return answer;
}

/**
 * Creates the plan's new project.
 *
 * @returns The project's id
 * @throws The refusal of the creation, or `plan_changed` once the owner chose
 * another project or disconnected, even while AntelopeJS Cloud created it
 */
async function createProject(
  connection: ActiveConnection,
  draft: NewProjectDraft,
  repository: string,
): Promise<string> {
  const tenantId = connection._id;
  const idempotencyKey = await setups().creationKey(tenantId, draft);
  if (idempotencyKey === undefined) throw refuse(PLAN_CHANGED);
  const body: NewProjectBody = {
    slug: draft.slug,
    region: draft.region,
    repository,
    branch: defaultBranch(PRODUCTION),
  };
  const created = await sendCreation(connection, body, idempotencyKey);
  if (created.kind !== "ok") {
    throw await refusalOf(tenantId, created, PROJECT_CREATION_REFUSALS);
  }
  const planned = await setups().read(tenantId);
  if (planned?.creationKey !== idempotencyKey) throw refuse(PLAN_CHANGED);
  return created.value.projectId;
}

async function applyProject(
  connection: ActiveConnection,
  draft: ProjectDraft,
  repository: string,
): Promise<Extract<ApplyItem, { step: "project" }>> {
  const { _id: tenantId, projectId } = connection;
  if (projectId !== null) {
    return { step: "project", projectId, outcome: "existing" };
  }
  if (draft.kind === "existing") {
    await chooseProject(tenantId, { projectId: draft.projectId });
    return { step: "project", projectId: draft.projectId, outcome: "existing" };
  }
  const createdId = await createProject(connection, draft, repository);
  await connections().setProject(tenantId, createdId);
  await announce(tenantId);
  return { step: "project", projectId: createdId, outcome: "created" };
}

async function applyRepository(
  connection: ActiveConnection,
  projectId: string,
  repository: string,
): Promise<ApplyItem> {
  const linked = await callOrRefuse(
    connection,
    (api) => api.projectRepository.read(projectId),
    REPOSITORY_REFUSALS,
  );
  if (linked?.toLowerCase() !== repository.toLowerCase()) {
    if (isManaged(connection)) throw refuse(REPOSITORY_MISMATCH);
    const link = await callCloud(connection, (api) =>
      api.projectRepository.link(projectId, repository),
    );
    if (link.kind !== "ok") {
      throw await refusalOf(connection._id, link, REPOSITORY_REFUSALS);
    }
  }
  return { step: "repository", repository, outcome: "linked" };
}

const lastApply = new Map<string, Promise<unknown>>();

function ignore(): void {}

/**
 * Whose applies take their turn with the tenant's: its own, or, on a
 * connection AntelopeJS Cloud manages, those of every tenant, since they all
 * fill the one project it reaches.
 */
async function turnOf(tenantId: string): Promise<string> {
  const connection = await readConnection(tenantId);
  return connection && isManaged(connection)
    ? `project ${connection.projectId}`
    : `tenant ${tenantId}`;
}

/**
 * Runs `apply` once every apply asked for before it in the same `turn` has
 * ended: two runs that read an environment together would each create what it
 * lacks and generate their own secrets.
 */
async function inApplyTurn<T>(
  turn: string,
  apply: () => Promise<T>,
): Promise<T> {
  const before = lastApply.get(turn);
  if (before) logDecision("apply: another apply runs, this one waits for it");
  const run = (before ?? Promise.resolve()).then(apply);
  const ended = run.then(ignore, ignore);
  lastApply.set(turn, ended);
  try {
    return await run;
  } finally {
    if (lastApply.get(turn) === ended) lastApply.delete(turn);
  }
}

/**
 * Puts the tenant's project online as the first-run setup planned it: the
 * project, created when new with a Production that builds `env/production` of
 * the GitHub repository the module publishes, the link to that repository,
 * then each chosen stage. A project the plan creates, and the project a
 * connection AntelopeJS Cloud manages reaches, are filled: Production, then
 * each stage, created empty, get the app, its volume and its address on the
 * port `antelope.config.ts` gives its API, the dashboard its work tree
 * builds, the databases its modules need, the app's connection to them and
 * the variables AntelopeJS Cloud decides, generated secrets included. A
 * project the plan links keeps the services and the network settings it has,
 * and each stage it adds starts with the services of Production and
 * secrets of its own.
 * The project a connection AntelopeJS Cloud manages reaches is never created
 * or chosen here, and its repository is never linked: Cloud keeps that to the
 * workspace's members, so a project that builds another repository stops the
 * run. Each step reads what exists first, so a run after a failed one creates
 * only what is missing. Every run of the plan creates its new project under
 * one stored `Idempotency-Key`, and publishes only the project AntelopeJS
 * Cloud answers for that key. A stage another run created is taken as it is.
 * So a run whose answer was lost and a double-submitted apply both converge
 * on one project, and a project someone else created under the planned name
 * is refused. A stage the plan does not include is reported, and the run goes
 * on.
 *
 * Applies of one tenant take their turn one after the other in the server: a
 * second click waits for the first, then finds what it created. So do the
 * applies of every tenant on the project of a managed connection.
 *
 * The tenant's open pages read the project again once the run ends, one that
 * stopped midway included.
 *
 * @returns What each step did, in order.
 * @throws The refusal of the first step that failed: the run stops there.
 */
export async function applySetup(tenantId: string): Promise<ApplyItem[]> {
  return inApplyTurn(await turnOf(tenantId), () =>
    applyOnce(tenantId).finally(() => announceProject(tenantId)),
  );
}

async function applyOnce(tenantId: string): Promise<ApplyItem[]> {
  const connection = await readConnection(tenantId);
  if (connection?.state !== "connected") throw refuse(NOT_CONNECTED);
  const model = setups();
  const stored = await model.read(tenantId);
  const draft: ProjectDraft | undefined = isManaged(connection)
    ? existingDraft(connection.projectId)
    : (stored?.project ??
      (connection.projectId === null
        ? undefined
        : existingDraft(connection.projectId)));
  if (!draft) throw refuse(PROJECT_REQUIRED);
  if (!stored) await model.chooseProject(tenantId, draft);
  const remote = (await readPublishedRepository()).remote;
  if (!remote?.webUrl) throw refuse(NO_GITHUB_REMOTE);
  const project = await applyProject(connection, draft, remote.label);
  const repository = await applyRepository(
    connection,
    project.projectId,
    remote.label,
  );
  if (stored?.repositoryNotVisible) {
    await model.markRepositoryNotVisible(tenantId, false);
  }
  const { projectId } = project;
  logDecision(
    `apply: project ${projectId} ${project.outcome}, ${servicesPlanOf(draft, isManaged(connection))} its services, stages ${(stored?.environments ?? []).join(" ") || "none"}`,
  );
  const rollout = await applyRollout(
    connection,
    projectId,
    stored?.environments ?? [],
    await rolloutPlan(
      servicesPlanOf(draft, isManaged(connection)),
      remote.label,
    ),
  );
  await model.markApplied(
    tenantId,
    stored?.environments ?? [],
    { at: new Date(), projectId },
    rollout.notOnPlan,
    failuresOf(rollout.items).map(({ step, name, status, code }) => ({
      step,
      name,
      status,
      code,
    })),
  );
  logDecision(
    `apply: ${rollout.items.length} steps, ${failuresOf(rollout.items).length} failed`,
  );
  return [project, repository, ...rollout.items];
}
