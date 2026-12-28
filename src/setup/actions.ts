import { z } from "zod";
import { PROJECT_REFUSALS } from "../connection/actions";
import { announceProject } from "../connection/announce";
import { readCloud } from "../connection/cloud";
import { sharedReads } from "../connection/shared-reads";
import {
  type ActiveConnection,
  type CurrentConnection,
  isManaged,
  type ManagedConnection,
  readConnection,
} from "../connection/current";
import {
  badRequest,
  callOrRefuse,
  conflict,
  MANAGED_CONNECTION,
  NOT_CONNECTED,
  refuse,
} from "../connection/refusals";
import {
  readPublishedRepository,
  type Repository,
} from "../connection/repository";
import { toView } from "../connection/view";
import { readDashboardBuild } from "../dashboard/dockerfile";
import { appAddressOf } from "../environments/address";
import { appStorageOf } from "./storage";
import { slugify } from "../slug";
import { readProjectConfig } from "../variables/project-config";
import { logPlan } from "../log";
import { type EnvironmentDeploy, plannedDeploy } from "./deploy";
import {
  blocking,
  MISSING_ENVIRONMENT,
  readEnvironment,
  readExpected,
  readProjectNow,
} from "./lacks";
import { servicesPlanOf } from "./rollout";
import {
  type RepositoryLink,
  type SetupFacts,
  type SetupLacks,
  type SetupProject,
  type SetupState,
  setupSteps,
} from "./steps";
import { EXTRA_STAGES, existingDraft, setups, type StoredSetup } from "./store";

const PROJECT_NAME_REQUIRED = badRequest("project_name_required");
const PROJECT_REQUIRED = conflict("project_required");
const PROJECT_SLUG_TAKEN = conflict("project_slug_taken");
const INVALID_STAGES = badRequest("invalid_stages");
const PROJECT_PUBLISHED = conflict("project_published");

const newProjectSchema = z.object({
  slug: z.string(),
  region: z.string().min(1),
});

const existingProjectSchema = z.object({ projectId: z.string().min(1) });

const stagesSchema = z.object({
  preview: z.boolean().nullish(),
  staging: z.boolean().nullish(),
});

/** What the New project dialog sends. */
export type NewProjectInput = z.infer<typeof newProjectSchema>;

/** Reads the body of the New project dialog. */
export function parseNewProject(
  body: Parameters<typeof newProjectSchema.safeParse>[0],
): NewProjectInput | undefined {
  return newProjectSchema.safeParse(body).data;
}

/** What the Link existing project dialog sends. */
export type ExistingProjectInput = z.infer<typeof existingProjectSchema>;

/** Reads the body of the Link existing project dialog. */
export function parseExistingProject(
  body: Parameters<typeof existingProjectSchema.safeParse>[0],
): ExistingProjectInput | undefined {
  return existingProjectSchema.safeParse(body).data;
}

/** What the Environments dialog sends: whether each stage is ticked. */
export type StagesInput = z.infer<typeof stagesSchema>;

/** Reads the body of the Environments dialog. */
export function parseStages(
  body: Parameters<typeof stagesSchema.safeParse>[0],
): StagesInput | undefined {
  return stagesSchema.safeParse(body).data;
}

async function requirePlannable(tenantId: string, projectId?: string) {
  const stored = await readConnection(tenantId);
  if (stored?.state !== "connected") throw refuse(NOT_CONNECTED);
  if (isManaged(stored)) throw refuse(MANAGED_CONNECTION);
  if (stored.projectId !== null && stored.projectId !== projectId) {
    throw refuse(PROJECT_PUBLISHED);
  }
  return stored;
}

/**
 * Plans a new project, named by the dialog's `slug` and placed in its
 * `region`. Nothing is created on AntelopeJS Cloud before the plan is applied.
 *
 * @throws The refusal of a name a project of the workspace already has, or of
 * a DMS that publishes a project already.
 */
export async function planNewProject(
  tenantId: string,
  input: NewProjectInput | undefined,
): Promise<void> {
  const slug = input ? slugify(input.slug) : "";
  if (!input || slug === "") throw refuse(PROJECT_NAME_REQUIRED);
  const { projects } = await callOrRefuse(
    await requirePlannable(tenantId),
    (api) => api.listProjects(),
    PROJECT_REFUSALS,
  );
  if (projects.some((project) => project.slug === slug)) {
    throw refuse(PROJECT_SLUG_TAKEN);
  }
  await setups().chooseProject(tenantId, {
    kind: "new",
    slug,
    region: input.region,
  });
  await announceProject(tenantId);
}

/**
 * Plans to publish a project the workspace has, once AntelopeJS Cloud confirms
 * it. The connection uses it once the plan is applied.
 *
 * @throws The refusal of a DMS that publishes another project already.
 */
export async function planExistingProject(
  tenantId: string,
  input: ExistingProjectInput | undefined,
): Promise<void> {
  if (!input) throw refuse(badRequest("project_required"));
  const project = await callOrRefuse(
    await requirePlannable(tenantId, input.projectId),
    (api) => api.readProject(input.projectId),
    PROJECT_REFUSALS,
  );
  await setups().chooseProject(tenantId, {
    kind: "existing",
    projectId: project.id,
  });
  await announceProject(tenantId);
}

/**
 * Plans the stages the dialog ticks beside Production.
 *
 * @throws The refusal of a body that is not the dialog's: the stages chosen
 * stay as they were.
 */
export async function planStages(
  tenantId: string,
  ticked: StagesInput | undefined,
): Promise<void> {
  if (!ticked) throw refuse(INVALID_STAGES);
  const stages = EXTRA_STAGES.filter((stage) => ticked[stage] === true);
  await keepConnectedProject(tenantId);
  if (!(await setups().chooseEnvironments(tenantId, stages))) {
    throw refuse(PROJECT_REQUIRED);
  }
  await announceProject(tenantId);
}

/** The project a stored connection publishes, `null` for none. */
function connectedProject(
  stored: CurrentConnection | undefined,
): string | null {
  return stored?.state === "connected" ? stored.projectId : null;
}

/**
 * Stores the plan of a tenant that has none and publishes a project already:
 * to publish that project, which the Connection page chose or the connection
 * AntelopeJS Cloud manages reaches.
 */
async function keepConnectedProject(tenantId: string): Promise<void> {
  const projectId = connectedProject(await readConnection(tenantId));
  if (projectId === null || (await setups().read(tenantId))) return;
  await setups().chooseProject(tenantId, existingDraft(projectId));
}

/**
 * The tenant's stored setup. A tenant that stored none and publishes a
 * project, chosen on the Connection page, plans that project and nothing
 * else. A connection AntelopeJS Cloud manages always plans the project it
 * reaches, whatever was stored.
 */
export async function readSetup(
  tenantId: string,
  connection?: CurrentConnection,
): Promise<StoredSetup | undefined> {
  const [stored, current] = await Promise.all([
    setups().read(tenantId),
    connection ?? readConnection(tenantId),
  ]);
  const projectId = connectedProject(current);
  if (!current || projectId === null) return stored;
  if (stored && !isManaged(current)) return stored;
  return {
    environments: [],
    applied: null,
    notOnPlan: [],
    creationKey: null,
    repositoryNotVisible: false,
    failures: [],
    unfinishedCopies: [],
    ...stored,
    _id: tenantId,
    project: existingDraft(projectId),
  };
}

/** The project the setup puts online, and whether AntelopeJS Cloud refused to say for a revoked credential. */
async function resolveProject(
  stored: CurrentConnection | undefined,
  setup: StoredSetup | undefined,
): Promise<Pick<SetupFacts, "project" | "revoked">> {
  const draft = setup?.project;
  const project = draft?.kind === "new" ? { ...draft, isNew: true } : null;
  const planned = { project, revoked: false };
  if (stored?.state !== "connected") return planned;
  const projectId =
    stored.projectId ?? (draft?.kind === "existing" ? draft.projectId : null);
  if (projectId === null) return planned;
  const read = await readCloud(stored, (api) => api.readProject(projectId));
  const known: SetupProject =
    read.kind === "ok"
      ? { slug: read.value.slug, region: read.value.region, isNew: false }
      : { slug: projectId, region: null, isNew: false };
  return { project: known, revoked: read.kind === "revoked" };
}

const UNCHECKED = { kind: "unchecked" } as const;
const PRODUCTION = "production";

/** The repository a connection AntelopeJS Cloud manages builds, against the one this DMS works on. */
async function readRepositoryLink(
  stored: ManagedConnection,
  repository: string,
): Promise<RepositoryLink> {
  const linked = await readCloud(stored, (api) =>
    api.projectRepository.read(stored.projectId),
  );
  if (linked.kind !== "ok") return UNCHECKED;
  return linked.value?.toLowerCase() === repository.toLowerCase()
    ? { kind: "matches" }
    : { kind: "differs", linked: linked.value };
}

/**
 * What each environment the plan fills in the project `projectId` still lacks
 * of what it puts there. One the project does not have lacks itself, except a
 * stage the workspace's plan refused.
 */
async function readLacks(
  stored: ActiveConnection,
  projectId: string,
  setup: StoredSetup | undefined,
  repository: string,
): Promise<SetupLacks> {
  const names = [PRODUCTION, ...(setup?.environments ?? [])];
  const refused: readonly string[] = setup?.notOnPlan ?? [];
  const read = await readCloud(stored, async (api) => {
    const [project, expected] = await Promise.all([
      readProjectNow(api, projectId),
      readExpected(repository),
    ]);
    const readings = names.map(async (name) => {
      const found = project.environments.find(
        (environment) => environment.name === name,
      );
      if (!found && refused.includes(name)) return [];
      const reading = found
        ? await readEnvironment(api, project, found.id, expected)
        : MISSING_ENVIRONMENT;
      return [{ name, reading }];
    });
    return (await Promise.all(readings)).flat();
  });
  if (read.kind !== "ok") return { kind: "unread" };
  const deploys: EnvironmentDeploy[] = [];
  for (const { name, reading } of read.value) {
    const { lacks } = reading;
    const deploy = await plannedDeploy(reading, "recent");
    logPlan(
      `plan ${name}: lacks ${lacks.length}, ${blocking(lacks).length} that stop it${deploy ? `, deploys ${deploy.commit}` : ""}`,
    );
    if (deploy) deploys.push({ environment: name, ...deploy });
  }
  return {
    kind: "read",
    environments: read.value.map(({ name, reading }) => ({
      name,
      lacks: reading.lacks,
    })),
    deploys,
  };
}

/**
 * What the setup reads of the project the connection reaches when the plan
 * fills its environments: what they lack, and, for a connection AntelopeJS
 * Cloud manages, which repository the project builds. A connection signed in
 * here links the repository itself, so it reads no link; a project whose
 * services the plan keeps is not read.
 */
async function readCloudFacts(
  stored: CurrentConnection | undefined,
  setup: StoredSetup | undefined,
  repository: Repository,
): Promise<Pick<SetupFacts, "repositoryLink" | "lacks">> {
  const unchecked = { repositoryLink: UNCHECKED, lacks: UNCHECKED };
  const label = repository.remote?.webUrl ? repository.remote.label : null;
  if (stored?.state !== "connected" || label === null) return unchecked;
  const { projectId } = stored;
  const managed = isManaged(stored);
  if (
    projectId === null ||
    servicesPlanOf(setup?.project, managed) === "keep"
  ) {
    return unchecked;
  }
  const repositoryLink = managed
    ? await readRepositoryLink(stored, label)
    : UNCHECKED;
  if (repositoryLink.kind === "differs")
    return { repositoryLink, lacks: UNCHECKED };
  return {
    repositoryLink,
    lacks: await readLacks(stored, projectId, setup, label),
  };
}

const shareCloudFacts =
  sharedReads<
    [
      Pick<SetupFacts, "project" | "revoked">,
      Pick<SetupFacts, "repositoryLink" | "lacks">,
    ]
  >();

/**
 * The tenant's first-run setup: its facts, read from the connection, the
 * stored plan, the repository the module publishes and its work tree, the
 * project's config and AntelopeJS Cloud, the plan the owner chose, and the
 * steps they give.
 */
export async function readSetupState(tenantId: string): Promise<SetupState> {
  const stored = await readConnection(tenantId);
  const reading = readProjectConfig();
  const [setup, repository, dashboard] = await Promise.all([
    readSetup(tenantId, stored),
    readPublishedRepository(),
    readDashboardBuild(),
  ]);
  const askCloud = () =>
    Promise.all([
      resolveProject(stored, setup),
      readCloudFacts(stored, setup, repository),
    ]);
  const [[projectFacts, cloudFacts], config] = await Promise.all([
    stored?.state === "connected"
      ? shareCloudFacts(
          stored,
          askCloud,
          JSON.stringify([
            setup?.project,
            setup?.environments,
            setup?.notOnPlan,
            repository.remote,
          ]),
        )
      : askCloud(),
    reading,
  ]);
  const facts: SetupFacts = {
    connection: toView(stored, new Date()),
    ...projectFacts,
    repository,
    appliedTo: setup?.applied?.projectId ?? null,
    address: appAddressOf(config),
    dashboard,
    storage: appStorageOf(config),
    failed: (setup?.failures.length ?? 0) > 0,
    ...cloudFacts,
  };
  return { facts, setup, steps: setupSteps(facts) };
}
