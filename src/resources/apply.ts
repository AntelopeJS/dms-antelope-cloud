import {
  type CloudApi,
  CloudApiError,
  type ResourcePlanRefusal,
} from "@antelopejs/cloud-sdk";
import {
  badRequest,
  cloudRefusal,
  NOT_CONNECTED,
  type Refusal,
  refuse,
} from "../connection/refusals";
import { announce } from "../connection/announce";
import { readCloud } from "../connection/cloud";
import type { StoredConnection } from "../connection/store";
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
  | { kind: "missing" };

const NO_PROJECT_CHOSEN = badRequest("project_required");

const APPLY_REFUSALS = {
  busy: { status: HTTP_UNAVAILABLE, error: "resources.apply_in_progress" },
  missing: {
    status: HTTP_UNPROCESSABLE,
    error: "resources.unknown_environment",
  },
} as const satisfies Record<"busy" | "missing", Refusal>;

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
 * and refuses before any write when it cannot be applied. The tenant's open
 * Resources pages then read again.
 *
 * @throws The refusal to answer with, as an `HTTPResult` whose message is an
 * i18n key the dashboard translates.
 */
export async function applyResources(
  tenantId: string,
  stored: StoredConnection | undefined,
  requested: string | undefined,
): Promise<void> {
  if (stored?.state !== "connected") throw refuse(NOT_CONNECTED);
  const { projectId } = stored;
  if (projectId === null) throw refuse(NO_PROJECT_CHOSEN);
  const { packages } = await readProjectModules();
  const outcome = await readCloud(stored, async (api): Promise<ApplyAnswer> => {
    const project = await api.readProject(projectId);
    const environment = pickEnvironment(project.environments, requested);
    if (!environment) return { kind: "missing" };
    return tryApply(api, projectId, environment.id, packages);
  });
  if (outcome.kind === "revoked") await announce(tenantId);
  if (outcome.kind === "missing") throw refuse(APPLY_REFUSALS.missing);
  if (outcome.kind !== "ok") {
    throw refuse(cloudRefusal(outcome, APPLY_REFUSALS));
  }
  if (outcome.value.kind !== "applied") throw refuse(refusalOf(outcome.value));
  await announceResources(tenantId);
}
