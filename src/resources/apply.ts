import {
  type CloudApi,
  CloudApiError,
  type ResourcePlanRefusal,
} from "@antelopejs/cloud-sdk";
import type { CurrentConnection } from "../connection/current";
import {
  badRequest,
  cloudRefusal,
  NOT_CONNECTED,
  type Refusal,
  refuse,
} from "../connection/refusals";
import { announce } from "../connection/announce";
import { readCloud } from "../connection/cloud";
import {
  type ProjectConfig,
  readProjectConfig,
} from "../variables/project-config";
import { rolesAmong } from "../environments/roles";
import { connect, plannedConnections } from "./connect";
import { readProjectModules } from "./modules";
import { PLAN_REFUSALS, refusalOfCloudKey } from "./refusals";
import { pickEnvironment } from "./read";
import { announceResources } from "./routes";

const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;
const HTTP_UNAVAILABLE = 503;

type ApplyAnswer =
  | { kind: "applied" }
  | { kind: "refused"; refusal: ResourcePlanRefusal }
  | { kind: "busy" }
  | { kind: "missing" }
  | { kind: "unconnected" };

const NO_PROJECT_CHOSEN = badRequest("project_required");

const APPLY_REFUSALS = {
  busy: { status: HTTP_UNAVAILABLE, error: "resources.apply_in_progress" },
  missing: {
    status: HTTP_UNPROCESSABLE,
    error: "resources.unknown_environment",
  },
  unconnected: { status: HTTP_CONFLICT, error: "resources.connect_failed" },
} as const satisfies Record<"busy" | "missing" | "unconnected", Refusal>;

const CLIENT_ERRORS = { from: 400, to: 499 };
const HTTP_UNAUTHORIZED = 401;

/** An environment of the project and its services. */
export interface EnvironmentServices {
  readonly id: string;
  readonly services: readonly { readonly id: string; readonly name: string }[];
}

/**
 * Connects the apps of an environment to its databases: each app service
 * gets the variables it lacks, following what its databases publish.
 *
 * @returns How many variables it added
 * @throws The `CloudApiError` of a read or a variable AntelopeJS Cloud refuses
 */
export async function connectEnvironment(
  api: CloudApi,
  projectId: string,
  environment: EnvironmentServices,
  config: ProjectConfig,
  dashboardDockerfile: string | null = null,
): Promise<number> {
  const [{ resources }, { variables }] = await Promise.all([
    api.environmentResources(projectId, environment.id),
    api.listVariables(projectId, environment.id),
  ]);
  const { apps: serviceIds } = await rolesAmong(
    api,
    environment.services,
    new Set(resources.map(({ serviceId }) => serviceId)),
    dashboardDockerfile,
  );
  const { missing } = plannedConnections(
    { resources, serviceIds, variables },
    config,
  );
  await connect(api, missing);
  return missing.length;
}

/**
 * Connects the apps of an environment to its databases. A variable
 * AntelopeJS Cloud refuses leaves the databases as they are, and reads as
 * `unconnected`.
 */
async function tryConnect(
  api: CloudApi,
  projectId: string,
  environment: EnvironmentServices,
  config: ProjectConfig,
): Promise<ApplyAnswer> {
  try {
    await connectEnvironment(api, projectId, environment, config);
    return { kind: "applied" };
  } catch (error) {
    const isRefused =
      error instanceof CloudApiError &&
      error.status !== HTTP_UNAUTHORIZED &&
      error.status >= CLIENT_ERRORS.from &&
      error.status <= CLIENT_ERRORS.to;
    if (!isRefused) throw error;
    return { kind: "unconnected" };
  }
}

async function tryApply(
  api: CloudApi,
  projectId: string,
  environmentId: string,
  packages: readonly string[],
): Promise<ApplyAnswer> {
  try {
    await api.applyResources(projectId, environmentId, packages);
    return { kind: "applied" };
  } catch (error) {
    if (!(error instanceof CloudApiError)) throw error;
    if (error.status === HTTP_UNAVAILABLE) return { kind: "busy" };
    const refusal =
      error.status === HTTP_CONFLICT
        ? refusalOfCloudKey(error.code)
        : undefined;
    if (!refusal) throw error;
    return { kind: "refused", refusal };
  }
}

function refusalOf(answer: Exclude<ApplyAnswer, { kind: "applied" }>): Refusal {
  if (answer.kind === "refused") {
    return {
      status: HTTP_CONFLICT,
      error: `resources.${PLAN_REFUSALS[answer.refusal].key}`,
    };
  }
  return APPLY_REFUSALS[answer.kind];
}

/**
 * Asks AntelopeJS Cloud, signed in with the tenant's stored token, to create
 * the databases the running project's modules need on an environment, named
 * by name or id, or the project's first one. Cloud computes the plan again
 * and refuses before any write when it cannot be applied. The environment's
 * apps are then connected to its databases, those it ran before included:
 * each gets the variable the project's `envOverrides` feed the module's
 * address from, following the connection variable the database publishes.
 * The tenant's open Resources pages then read again.
 *
 * @throws The refusal to answer with, as an `HTTPResult` whose message is an
 * i18n key the dashboard translates.
 */
export async function applyResources(
  tenantId: string,
  stored: CurrentConnection | undefined,
  requested: string | undefined,
): Promise<void> {
  if (stored?.state !== "connected") throw refuse(NOT_CONNECTED);
  const { projectId } = stored;
  if (projectId === null) throw refuse(NO_PROJECT_CHOSEN);
  const [{ packages }, config] = await Promise.all([
    readProjectModules(),
    readProjectConfig(),
  ]);
  const outcome = await readCloud(stored, async (api): Promise<ApplyAnswer> => {
    const project = await api.readProject(projectId);
    const environment = pickEnvironment(project.environments, requested);
    if (!environment) return { kind: "missing" };
    const applied = await tryApply(api, projectId, environment.id, packages);
    return applied.kind === "applied"
      ? tryConnect(api, projectId, environment, config)
      : applied;
  });
  if (outcome.kind === "revoked") await announce(tenantId);
  if (outcome.kind === "missing") throw refuse(APPLY_REFUSALS.missing);
  if (outcome.kind !== "ok") {
    throw refuse(cloudRefusal(outcome, APPLY_REFUSALS));
  }
  await announceResources(tenantId);
  if (outcome.value.kind !== "applied") throw refuse(refusalOf(outcome.value));
}
