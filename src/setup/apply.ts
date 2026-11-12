import { setTimeout as sleep } from "node:timers/promises";
import type { CloudApi, EnvironmentDetail } from "@antelopejs/cloud-sdk";
import { chooseProject, PROJECT_REFUSALS } from "../connection/actions";
import { announce, announceProject } from "../connection/announce";
import {
  type CloudCall,
  type CloudFailure,
  callCloud,
} from "../connection/cloud";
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
import { type ConnectedConnection, connections } from "../connection/store";
import {
  ADDRESS_REFUSALS,
  type AppAddress,
  appAddressOf,
  type OpenOutcome,
  openEnvironment,
} from "../environments/address";
import { defaultBranch } from "../environments/pipeline";
import { readProjectConfig } from "../variables/project-config";
import {
  type ExtraStage,
  type NewProjectDraft,
  type ProjectDraft,
  setups,
} from "./store";

/** What applying the plan did to one thing it names. */
export type ApplyItem =
  | { step: "project"; projectId: string; outcome: "created" | "existing" }
  | { step: "repository"; repository: string; outcome: "linked" }
  | {
      step: "environment";
      name: string;
      outcome: "created" | "existing" | "not_on_plan";
    }
  | AddressItem;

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

const PROJECT_REQUIRED = conflict("project_required");
const PLAN_CHANGED = conflict("plan_changed");
const NO_GITHUB_REMOTE = conflict("no_github_remote");
const ENVIRONMENT_LIMIT = "cloud.errors.limits.environments_per_project";
const ENVIRONMENT_NAME_TAKEN = "cloud.errors.project.environment_name_taken";
const PROJECT_SLUG_TAKEN = conflict("project_slug_taken");
const CREATION_IN_PROGRESS = "cloud.errors.projects.creation_in_progress";
const IN_PROGRESS_WAITS = 5;
const IN_PROGRESS_WAIT_MS = 1000;
const REPOSITORY_NOT_VISIBLE = unprocessable("repository_not_visible");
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
  connection: ConnectedConnection,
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

async function createProject(
  connection: ConnectedConnection,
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
  if (created.kind === "ok") return created.value.projectId;
  throw await refusalOf(tenantId, created, PROJECT_CREATION_REFUSALS);
}

async function applyProject(
  connection: ConnectedConnection,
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
  connection: ConnectedConnection,
  projectId: string,
  repository: string,
): Promise<ApplyItem> {
  const linked = await callOrRefuse(
    connection,
    (api) => api.projectRepository.read(projectId),
    REPOSITORY_REFUSALS,
  );
  if (linked?.toLowerCase() !== repository.toLowerCase()) {
    const link = await callCloud(connection, (api) =>
      api.projectRepository.link(projectId, repository),
    );
    if (link.kind !== "ok") {
      throw await refusalOf(connection._id, link, REPOSITORY_REFUSALS);
    }
  }
  return { step: "repository", repository, outcome: "linked" };
}

type StageOutcome = Extract<ApplyItem, { step: "environment" }>["outcome"];

async function applyStage(
  connection: ConnectedConnection,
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

interface EnvironmentsApplied {
  readonly items: ApplyItem[];
  readonly notOnPlan: ExtraStage[];
}

function listEnvironments(
  connection: ConnectedConnection,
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
  connection: ConnectedConnection,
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
  connection: ConnectedConnection,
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
 * The stages of the plan that exist once it ran, without an address of their
 * own still to be given: AntelopeJS Cloud opens a stage it copies from an
 * open Production, so this reads the environments again only for a plan
 * that has stages.
 */
async function openStages(
  connection: ConnectedConnection,
  projectId: string,
  port: number,
  { items }: EnvironmentsApplied,
): Promise<AddressItem[]> {
  const stages = items.flatMap((item) =>
    item.step === "environment" &&
    item.name !== PRODUCTION &&
    item.outcome !== "not_on_plan"
      ? [item.name]
      : [],
  );
  if (stages.length === 0) return [];
  return openEnvironments(
    connection,
    projectId,
    port,
    await listEnvironments(connection, projectId),
    stages,
  );
}

/**
 * The environments of the plan and their addresses: Production is opened on
 * `address` first, each chosen stage is then created with the services of
 * Production, and a stage still without an address gets one. With no port to
 * open them on, the stages are created and the reason is reported once; a
 * `null` address, of a project the plan links, opens nothing.
 */
async function applyRollout(
  connection: ConnectedConnection,
  projectId: string,
  stages: readonly ExtraStage[],
  address: AppAddress | null,
): Promise<EnvironmentsApplied> {
  const listed = await listEnvironments(connection, projectId);
  if (address?.kind !== "public") {
    const applied = await applyEnvironments(
      connection,
      projectId,
      stages,
      listed,
    );
    if (address !== null) {
      applied.items.push({ step: "address", outcome: address.kind });
    }
    return applied;
  }
  const { port } = address;
  const production = await openEnvironments(
    connection,
    projectId,
    port,
    listed,
    [PRODUCTION],
  );
  const applied = await applyEnvironments(
    connection,
    projectId,
    stages,
    listed,
  );
  const opened = await openStages(connection, projectId, port, applied);
  return {
    items: [...production, ...applied.items, ...opened],
    notOnPlan: applied.notOnPlan,
  };
}

/**
 * Puts the tenant's project online as the first-run setup planned it: the
 * project, created when new with a Production that builds `env/production` of
 * the GitHub repository the module publishes, the link to that repository,
 * then each chosen stage with the services of Production. A project the plan
 * creates also gets an address: the app of each of its environments listens
 * on the port `antelope.config.ts` gives its API and is opened to the
 * internet, Production first, so the stages copy it open. A project the plan
 * links keeps the network settings it has. Each step reads
 * what exists first, so a run after a failed one creates only what is
 * missing. Every run of the plan creates its new project under one stored
 * `Idempotency-Key`, and publishes only the project AntelopeJS Cloud answers
 * for that key. A stage another run created is taken as it is. So a run whose
 * answer was lost and a double-submitted apply both converge on one project,
 * and a project someone else created under the planned name is refused. A
 * stage the plan does not include is reported, and the run goes on.
 *
 * @returns What each step did, in order.
 * @throws The refusal of the first step that failed: the run stops there.
 */
export async function applySetup(tenantId: string): Promise<ApplyItem[]> {
  const connection = await connections().read(tenantId);
  if (connection?.state !== "connected") throw refuse(NOT_CONNECTED);
  const model = setups();
  const stored = await model.read(tenantId);
  const draft: ProjectDraft | undefined =
    stored?.project ??
    (connection.projectId === null
      ? undefined
      : { kind: "existing", projectId: connection.projectId });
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
  const rollout = await applyRollout(
    connection,
    projectId,
    stored?.environments ?? [],
    draft.kind === "new" ? appAddressOf(await readProjectConfig()) : null,
  );
  await model.markApplied(
    tenantId,
    { at: new Date(), projectId },
    rollout.notOnPlan,
  );
  await announceProject(tenantId);
  return [project, repository, ...rollout.items];
}
