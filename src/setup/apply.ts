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
import { defaultBranch } from "../environments/pipeline";
import { type ExtraStage, type ProjectDraft, setups } from "./store";

/** What applying the plan did to one thing it names. */
export type ApplyItem =
  | { step: "project"; projectId: string; outcome: "created" | "existing" }
  | { step: "repository"; repository: string; outcome: "linked" }
  | {
      step: "environment";
      name: string;
      outcome: "created" | "existing" | "not_on_plan";
    };

const PROJECT_REQUIRED = conflict("project_required");
const PLAN_CHANGED = conflict("plan_changed");
const NO_GITHUB_REMOTE = conflict("no_github_remote");
const ENVIRONMENT_LIMIT = "cloud.errors.limits.environments_per_project";
const ENVIRONMENT_NAME_TAKEN = "cloud.errors.project.environment_name_taken";
const SLUG_TAKEN = "cloud.errors.projects.slug_taken";
const PROJECT_SLUG_TAKEN = conflict("project_slug_taken");
const REPOSITORY_NOT_VISIBLE = unprocessable("repository_not_visible");
const NOT_GRANTED = "cloud.errors.projects.repository_not_granted";
const PRODUCTION = "production";

/**
 * A project creation as AntelopeJS Cloud reads it: the SDK's body, with the
 * repository its first service builds from, as `owner/name`, and the branch
 * Production tracks. The SDK's type does not declare them yet.
 */
type NewProjectBody = Parameters<CloudApi["createProject"]>[0] & {
  repository: string;
  branch: string;
};

const PROJECT_CREATION_REFUSALS: CloudRefusals = {
  missing: unprocessable("unknown_project"),
  codes: new Map([
    [SLUG_TAKEN, PROJECT_SLUG_TAKEN],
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

type NewProjectDraft = Extract<ProjectDraft, { kind: "new" }>;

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

function isSlugTaken(answer: CloudCall<unknown>): boolean {
  return answer.kind === "refused" && answer.code === SLUG_TAKEN;
}

/**
 * Whether the project under the planned slug may be this plan's, after a
 * creation that gave no value: AntelopeJS Cloud lost the answer of this run's
 * request, or refused the slug while another run's creation may have made
 * it.
 */
async function mayBeOwnProject(
  tenantId: string,
  slug: string,
  answer: CloudCall<unknown>,
): Promise<boolean> {
  if (answer.kind === "unreachable") return true;
  if (!isSlugTaken(answer)) return false;
  const creating = (await setups().read(tenantId))?.creating;
  return creating?.slug === slug && creating.runs > 1;
}

/**
 * The project under the planned slug when the connection publishes it
 * already: another run of this plan created and published it while this
 * run's creation was refused for its slug.
 */
async function publishedMeanwhile(
  connection: ConnectedConnection,
  slug: string,
): Promise<string | undefined> {
  const now = await connections().read(connection._id);
  if (now?.state !== "connected" || now.projectId === null) return undefined;
  const listed = await workspaceProjectId(connection, slug);
  return listed === now.projectId ? listed : undefined;
}

async function workspaceProjectId(
  connection: ConnectedConnection,
  slug: string,
): Promise<string | undefined> {
  const { projects } = await callOrRefuse(
    connection,
    (api) => api.listProjects(),
    PROJECT_REFUSALS,
  );
  return projects.find((project) => project.slug === slug)?.id;
}

async function isPlannedProject(
  connection: ConnectedConnection,
  projectId: string,
  { region }: NewProjectDraft,
  repository: string,
): Promise<boolean> {
  const project = await callOrRefuse(
    connection,
    (api) => api.readProject(projectId),
    PROJECT_REFUSALS,
  );
  if (project.region !== region) return false;
  const builds = await callOrRefuse(
    connection,
    (api) => api.projectRepository.read(projectId),
    REPOSITORY_REFUSALS,
  );
  return builds?.toLowerCase() === repository.toLowerCase();
}

async function createProject(
  connection: ConnectedConnection,
  draft: NewProjectDraft,
  repository: string,
): Promise<string> {
  const tenantId = connection._id;
  const { slug, region } = draft;
  if (!(await setups().recordCreation(tenantId, slug))) {
    throw refuse(PLAN_CHANGED);
  }
  const body: NewProjectBody = {
    slug,
    region,
    repository,
    branch: defaultBranch(PRODUCTION),
  };
  const created = await callCloud(connection, (api) => api.createProject(body));
  if (created.kind === "ok") return created.value.projectId;
  const published = isSlugTaken(created)
    ? await publishedMeanwhile(connection, slug)
    : undefined;
  if (
    published !== undefined &&
    (await isPlannedProject(connection, published, draft, repository))
  ) {
    return published;
  }
  const listed = (await mayBeOwnProject(tenantId, slug, created))
    ? await workspaceProjectId(connection, slug)
    : undefined;
  if (listed === undefined) {
    if (created.kind !== "unreachable") {
      await setups().forgetCreation(tenantId, slug);
    }
    throw await refusalOf(tenantId, created, PROJECT_CREATION_REFUSALS);
  }
  if (await isPlannedProject(connection, listed, draft, repository)) {
    return listed;
  }
  await setups().forgetCreation(tenantId, slug);
  throw refuse(PROJECT_SLUG_TAKEN);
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
  await setups().clearCreation(tenantId);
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

async function applyEnvironments(
  connection: ConnectedConnection,
  projectId: string,
  stages: readonly ExtraStage[],
): Promise<EnvironmentsApplied> {
  const existing = await callOrRefuse(
    connection,
    (api) => api.environments.list(projectId),
    PROJECT_REFUSALS,
  );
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
 * Puts the tenant's project online as the first-run setup planned it: the
 * project, created when new with a Production that builds `env/production` of
 * the GitHub repository the module publishes, the link to that repository,
 * then each chosen stage with the services of Production. Each step reads
 * what exists first, so a run after a failed one creates only what is
 * missing. The project a run of this plan asked for is published once
 * AntelopeJS Cloud holds it in the planned region, building from this
 * repository, and a stage another run created is taken as it is, so a run
 * whose answer was lost and a double-submitted apply both converge on one
 * project. A project someone else created under the planned name is refused,
 * and so is one met after AntelopeJS Cloud refused the plan's last creation. A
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
  const environments = await applyEnvironments(
    connection,
    project.projectId,
    stored?.environments ?? [],
  );
  await model.markApplied(
    tenantId,
    { at: new Date(), projectId: project.projectId },
    environments.notOnPlan,
  );
  await announceProject(tenantId);
  return [project, repository, ...environments.items];
}
