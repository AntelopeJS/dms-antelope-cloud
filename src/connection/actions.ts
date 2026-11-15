import { createDevice, type DeviceAuthorization } from "@antelopejs/cloud-sdk";
import { z } from "zod";
import { stopFollowing } from "../deployments/follow";
import { setups } from "../setup/store";
import { announce, announceProject } from "./announce";
import { endpoint, readCloud } from "./cloud";
import { DEVICE_NAME, startDeviceFlow } from "./device-flow";
import {
  badRequest,
  CLOUD_UNREACHABLE,
  type CloudRefusals,
  conflict,
  NOT_CONNECTED,
  refuse,
  refuseCloud,
  unprocessable,
} from "./refusals";
import { connections } from "./store";

const projectChoiceSchema = z.object({ projectId: z.string().min(1) });

/** How a page refuses a read of a project: a project the workspace lacks is unknown. */
export const PROJECT_REFUSALS: CloudRefusals = {
  missing: unprocessable("unknown_project"),
};

const ALREADY_CONNECTED = conflict("already_connected");
const NO_PROJECT_CHOSEN = badRequest("project_required");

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
 */
export async function connect(
  tenantId: string,
  startedBy: string,
): Promise<void> {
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
  await connections().removeUnconnected(tenantId);
  await announce(tenantId);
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
  await setups().clearCreation(tenantId);
  await announce(tenantId);
}

/** Forgets the project of the tenant's connection and keeps its sign-in. */
export async function disconnect(tenantId: string): Promise<void> {
  stopFollowing(tenantId);
  await connections().setProject(tenantId, null);
  await setups().clearCreation(tenantId);
  await announce(tenantId);
}

/**
 * Deletes whatever the module stores for the tenant, its token and its
 * first-run setup included.
 */
export async function signOut(tenantId: string): Promise<void> {
  stopFollowing(tenantId);
  await Promise.all([
    connections().delete(tenantId),
    setups().delete(tenantId),
  ]);
  await announce(tenantId);
  await announceProject(tenantId);
}
