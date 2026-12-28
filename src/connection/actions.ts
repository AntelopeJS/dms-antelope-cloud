import { createDevice, type DeviceAuthorization } from "@antelopejs/cloud-sdk";
import { z } from "zod";
import { cloudSettings } from "../config";
import { stopFollowing } from "../deployments/follow";
import { existingDraft, setups } from "../setup/store";
import { announce, announceProject } from "./announce";
import { endpoint, readCloud } from "./cloud";
import { DEVICE_NAME, startDeviceFlow } from "./device-flow";
import {
  badRequest,
  CLOUD_UNREACHABLE,
  type CloudRefusals,
  conflict,
  MANAGED_CONNECTION,
  NOT_CONNECTED,
  refuse,
  refuseCloud,
  unprocessable,
} from "./refusals";
import { type Actor, connections } from "./store";

const projectChoiceSchema = z.object({ projectId: z.string().min(1) });

/** How a page refuses a read of a project: a project the workspace lacks is unknown. */
export const PROJECT_REFUSALS: CloudRefusals = {
  missing: unprocessable("unknown_project"),
};

const ALREADY_CONNECTED = conflict("already_connected");
const NO_PROJECT_CHOSEN = badRequest("project_required");

/**
 * Refuses an action on a connection AntelopeJS Cloud manages: a development
 * environment gives the module its token and project, so there is no sign-in
 * to start, cancel or end, and no project to choose or forget.
 */
function refuseWhenManaged(): void {
  if (cloudSettings().managed) throw refuse(MANAGED_CONNECTION);
}

async function authorizeDevice(): Promise<DeviceAuthorization> {
  try {
    return await createDevice(DEVICE_NAME, endpoint());
  } catch {
    throw refuse(CLOUD_UNREACHABLE);
  }
}

/**
 * Starts a device sign-in for the tenant, in place of a pending or failed
 * one. A signed-in tenant is refused unless AntelopeJS Cloud refuses its token,
 * and so is a tenant signed in while the sign-in starts.
 *
 * @throws The `managed_connection` refusal when AntelopeJS Cloud manages the
 * connection. So do the actions below.
 */
export async function connect(
  tenantId: string,
  startedBy: NonNullable<Actor>,
): Promise<void> {
  refuseWhenManaged();
  const stored = await connections().read(tenantId);
  if (stored?.state === "connected") {
    const access = await readCloud(stored, (api) => api.listProjects());
    if (access.kind !== "revoked") throw refuse(ALREADY_CONNECTED);
  }
  const revoked = stored?.state === "connected" ? stored.token : undefined;
  const authorization = await authorizeDevice();
  if (!(await startDeviceFlow(tenantId, startedBy, authorization, revoked))) {
    throw refuse(ALREADY_CONNECTED);
  }
  await announce(tenantId);
}

/** Forgets the tenant's pending or failed sign-in. A signed-in tenant stays. */
export async function cancel(tenantId: string): Promise<void> {
  refuseWhenManaged();
  await connections().removeUnconnected(tenantId);
  await announce(tenantId);
}

/**
 * Ends the pending sign-ins of a user who may no longer sign a workspace in:
 * those they started, in every workspace, since the right to the module's
 * pages is the platform owner's. A finished sign-in stays.
 *
 * @param unnamedIn The workspaces whose pending sign-in ends too when it
 * names no user, as one an earlier version stored.
 */
export async function endSignInsOf(
  userId: string,
  unnamedIn: readonly string[] = [],
): Promise<void> {
  const tenantIds = await connections().removeStartedBy(userId, unnamedIn);
  for (const tenantId of tenantIds) await announce(tenantId);
}

/** What the Choose project dialog sends. */
export type ProjectChoice = z.infer<typeof projectChoiceSchema>;

/** Reads the body of the Choose project dialog. */
export function parseProjectChoice(
  body: Parameters<typeof projectChoiceSchema.safeParse>[0],
): ProjectChoice | undefined {
  return projectChoiceSchema.safeParse(body).data;
}

/**
 * Sets the project this DMS publishes, once AntelopeJS Cloud confirms the
 * workspace has it. When AntelopeJS Cloud refuses the token, the open pages
 * read the connection again and show the sign-in as revoked.
 */
export async function chooseProject(
  tenantId: string,
  choice: ProjectChoice | undefined,
): Promise<void> {
  refuseWhenManaged();
  if (!choice) throw refuse(NO_PROJECT_CHOSEN);
  const model = connections();
  const stored = await model.read(tenantId);
  if (stored?.state !== "connected") throw refuse(NOT_CONNECTED);
  const project = await readCloud(stored, (api) =>
    api.readProject(choice.projectId),
  );
  if (project.kind !== "ok") {
    throw await refuseCloud(tenantId, project, PROJECT_REFUSALS);
  }
  await model.setProject(tenantId, project.value.id);
  await planChosenProject(tenantId, project.value.id);
  await announce(tenantId);
  await announceProject(tenantId);
}

/**
 * Makes a first-run setup that planned to create a project plan the one the
 * Connection page chose instead, so its apply and the publishes to it keep
 * that project's services as a linked project's. The project that plan
 * created stays planned as created.
 */
async function planChosenProject(
  tenantId: string,
  projectId: string,
): Promise<void> {
  const stored = await setups().read(tenantId);
  if (stored?.project.kind !== "new") return;
  if (stored.applied?.projectId === projectId) return;
  await setups().chooseProject(tenantId, existingDraft(projectId));
}

/**
 * Forgets the project of the tenant's connection and the first-run setup's
 * plan, and keeps its sign-in: the setup then asks for the project again
 * instead of planning to create the one it already created.
 */
export async function disconnect(tenantId: string): Promise<void> {
  refuseWhenManaged();
  stopFollowing(tenantId);
  await connections().setProject(tenantId, null);
  await setups().delete(tenantId);
  await announce(tenantId);
}

/**
 * Deletes whatever the module stores for the tenant, its token and its
 * first-run setup included, and stops following its deployments.
 */
export async function forgetTenant(tenantId: string): Promise<void> {
  stopFollowing(tenantId);
  await Promise.all([
    connections().delete(tenantId),
    setups().delete(tenantId),
  ]);
}

/** Signs the tenant out: {@link forgetTenant}, then its open pages read again. */
export async function signOut(tenantId: string): Promise<void> {
  refuseWhenManaged();
  await forgetTenant(tenantId);
  await announce(tenantId);
  await announceProject(tenantId);
}
